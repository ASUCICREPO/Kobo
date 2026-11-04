import json
import boto3
import os
import uuid
from datetime import datetime, timezone, timedelta

dynamodb = boto3.resource('dynamodb')
sqs = boto3.client('sqs')


def create_response(status_code: int, body: dict) -> dict:
    return {
        'statusCode': status_code,
        'headers': {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        },
        'body': json.dumps(body),
    }


def lambda_handler(event, context):
    try:
        sync_queue_url   = os.environ.get('SYNC_QUEUE_URL')
        sync_jobs_table  = os.environ.get('SYNC_JOBS_TABLE')
        documents_table  = os.environ.get('DOCUMENTS_TABLE')

        if not all([sync_queue_url, sync_jobs_table, documents_table]):
            raise ValueError('Missing required environment variables')

        # Count PENDING documents
        docs_table = dynamodb.Table(documents_table)
        pending = docs_table.scan(
            FilterExpression='syncStatus = :status',
            ExpressionAttributeValues={':status': 'PENDING'},
        )
        files_total = pending.get('Count', 0)

        # Create sync job record
        job_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc)
        ttl = int((now + timedelta(days=7)).timestamp())

        jobs_table = dynamodb.Table(sync_jobs_table)
        jobs_table.put_item(Item={
            'jobId':           job_id,
            'status':          'PENDING',
            'createdAt':       now.isoformat(),
            'filesTotal':      files_total,
            'filesProcessed':  0,
            'ttl':             ttl,
        })

        # Push to SQS
        sqs.send_message(
            QueueUrl=sync_queue_url,
            MessageBody=json.dumps({'jobId': job_id}),
            MessageGroupId='sync',  # not needed for standard queue but harmless
        )

        return create_response(202, {
            'jobId':      job_id,
            'status':     'PENDING',
            'filesTotal': files_total,
        })

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error triggering sync: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
