"""
Trigger-sync Lambda.

Sends one SQS message per PENDING or FAILED document so the ingest Lambda
processes documents independently (one doc per message, reportBatchItemFailures).

Also resets any stale SYNCING documents (stuck for >30 min) to FAILED so they
are retried on the next sync.
"""
import json
import os
import uuid
import logging
import boto3
from datetime import datetime, timezone, timedelta

logger = logging.getLogger()
logger.setLevel(logging.INFO)

dynamodb = boto3.resource('dynamodb')
sqs      = boto3.client('sqs')

STALE_SYNCING_MINUTES = 30


def create_response(status_code: int, body: dict) -> dict:
    return {
        'statusCode': status_code,
        'headers': {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': os.environ.get('FRONTEND_URL', 'http://localhost:3000'),
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        },
        'body': json.dumps(body),
    }


def is_admin(event) -> bool:
    claims = (event.get('requestContext', {})
                  .get('authorizer', {})
                  .get('claims', {}))
    groups_raw = claims.get('cognito:groups', '')
    if isinstance(groups_raw, list):
        return 'kobo-admin' in groups_raw
    return 'kobo-admin' in [g.strip() for g in groups_raw.split(',') if g.strip()]


def scan_all(table, **kwargs) -> list:
    """Paginate a DynamoDB scan and return all items."""
    items = []
    last_key = None
    while True:
        if last_key:
            kwargs['ExclusiveStartKey'] = last_key
        resp = table.scan(**kwargs)
        items.extend(resp.get('Items', []))
        last_key = resp.get('LastEvaluatedKey')
        if not last_key:
            break
    return items


def lambda_handler(event, context):
    if not is_admin(event):
        return create_response(403, {'error': 'Forbidden'})

    try:
        sync_queue_url  = os.environ.get('SYNC_QUEUE_URL')
        sync_jobs_table = os.environ.get('SYNC_JOBS_TABLE')
        documents_table = os.environ.get('DOCUMENTS_TABLE')

        if not all([sync_queue_url, sync_jobs_table, documents_table]):
            return create_response(500, {'error': 'Internal server error'})

        docs_table = dynamodb.Table(documents_table)
        now        = datetime.now(timezone.utc)

        # ── Stale-SYNCING sweep ───────────────────────────────────────────
        # Reset docs stuck in SYNCING for more than STALE_SYNCING_MINUTES to FAILED
        # so they are picked up and retried on this sync.
        stale_cutoff = (now - timedelta(minutes=STALE_SYNCING_MINUTES)).isoformat()
        stale_docs = scan_all(
            docs_table,
            FilterExpression='syncStatus = :s',
            ExpressionAttributeValues={':s': 'SYNCING'},
        )
        stale_reset_count = 0
        for doc in stale_docs:
            last_updated = doc.get('lastSyncedAt') or doc.get('uploadedAt') or ''
            if last_updated < stale_cutoff:
                docs_table.update_item(
                    Key={'documentId': doc['documentId']},
                    UpdateExpression='SET syncStatus = :f, errorMessage = :msg',
                    ConditionExpression='syncStatus = :s',
                    ExpressionAttributeValues={
                        ':f':   'FAILED',
                        ':msg': f'Stuck in SYNCING for >{STALE_SYNCING_MINUTES} min — reset to FAILED for retry',
                        ':s':   'SYNCING',
                    },
                )
                stale_reset_count += 1
                logger.info(json.dumps({'message': 'Reset stale SYNCING doc', 'documentId': doc['documentId']}))

        if stale_reset_count:
            logger.info(json.dumps({'message': 'Stale SYNCING reset', 'count': stale_reset_count}))

        # ── Collect PENDING and FAILED documents ──────────────────────────
        pending_docs = scan_all(
            docs_table,
            FilterExpression='syncStatus = :p OR syncStatus = :f',
            ExpressionAttributeValues={':p': 'PENDING', ':f': 'FAILED'},
        )
        files_total = len(pending_docs)

        if files_total == 0:
            logger.info(json.dumps({'message': 'No documents to sync'}))
            return create_response(202, {'jobId': None, 'status': 'NO_OP', 'filesTotal': 0})

        # ── Create sync job ───────────────────────────────────────────────
        job_id = str(uuid.uuid4())
        ttl    = int((now + timedelta(days=7)).timestamp())

        jobs_table = dynamodb.Table(sync_jobs_table)
        jobs_table.put_item(Item={
            'jobId':          job_id,
            'status':         'PENDING',
            'createdAt':      now.isoformat(),
            'filesTotal':     files_total,
            'filesProcessed': 0,
            'ttl':            ttl,
        })

        # ── Send one SQS message per document ─────────────────────────────
        for doc in pending_docs:
            sqs.send_message(
                QueueUrl=sync_queue_url,
                MessageBody=json.dumps({
                    'jobId':      job_id,
                    'documentId': doc['documentId'],
                }),
            )

        logger.info(json.dumps({'message': 'Sync triggered', 'jobId': job_id, 'filesTotal': files_total}))

        return create_response(202, {
            'jobId':      job_id,
            'status':     'PENDING',
            'filesTotal': files_total,
        })

    except Exception as e:
        logger.error(json.dumps({'message': 'Error triggering sync', 'error': str(e)}))
        return create_response(500, {'error': 'Internal server error'})
