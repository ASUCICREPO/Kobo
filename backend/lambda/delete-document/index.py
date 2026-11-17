import json
import os
import boto3
import re

dynamodb = boto3.resource('dynamodb')
s3 = boto3.client('s3')
s3vectors = boto3.client('s3vectors')

S3_KEY_PATTERN = re.compile(r'^documents/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-')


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


def get_vector_keys_for_file(vector_bucket_name: str, index_name: str, file_id: str) -> list:
    """Return all vector keys for file_id using paginated list_vectors."""
    keys = []
    next_token = None
    while True:
        kwargs = {
            'vectorBucketName': vector_bucket_name,
            'indexName': index_name,
            'returnMetadata': False,
        }
        if next_token:
            kwargs['nextToken'] = next_token
        resp = s3vectors.list_vectors(**kwargs)
        for v in resp.get('vectors', []):
            if v['key'].startswith(f'{file_id}:'):
                keys.append(v['key'])
        next_token = resp.get('nextToken')
        if not next_token:
            break
    return keys


def lambda_handler(event, context):
    if not is_admin(event):
        return create_response(403, {'error': 'Forbidden'})

    try:
        table_name         = os.environ.get('TABLE_NAME')
        bucket_name        = os.environ.get('BUCKET_NAME')
        vector_bucket_name = os.environ.get('VECTOR_BUCKET_NAME')
        index_name         = os.environ.get('INDEX_NAME')

        if not all([table_name, bucket_name, vector_bucket_name, index_name]):
            return create_response(500, {'error': 'Internal server error'})

        document_id = event.get('pathParameters', {}).get('id')
        if not document_id:
            return create_response(400, {'error': 'Document ID is required'})

        table = dynamodb.Table(table_name)

        # ── Step 1: Fetch the document record ────────────────────────────
        response = table.get_item(Key={'documentId': document_id})
        item = response.get('Item')
        if not item:
            return create_response(404, {'error': f'Document {document_id} not found'})

        # ── Validate s3Key format ─────────────────────────────────────────
        s3_key = item.get('s3Key', '')
        if s3_key and not S3_KEY_PATTERN.match(s3_key):
            print(f'[delete] Unexpected s3Key format: {s3_key}')
            return create_response(500, {'error': 'Internal server error'})

        # ── Step 2: Delete vectors from S3 Vectors ───────────────────────
        filename = item.get('filename', '')
        file_id = filename.rsplit('.', 1)[0] if '.' in filename else filename

        if file_id:
            doc_keys = get_vector_keys_for_file(vector_bucket_name, index_name, file_id)
        else:
            doc_keys = []

        if doc_keys:
            BATCH = 500
            for start in range(0, len(doc_keys), BATCH):
                s3vectors.delete_vectors(
                    vectorBucketName=vector_bucket_name,
                    indexName=index_name,
                    keys=doc_keys[start:start + BATCH],
                )
            print(f'[delete] Deleted {len(doc_keys)} vector(s) for document {document_id}')
        else:
            print(f'[delete] No vectors found for document {document_id} — skipping vector deletion')

        # ── Step 3: Delete the file from S3 ─────────────────────────────
        if s3_key:
            s3.delete_object(Bucket=bucket_name, Key=s3_key)
            print(f'[delete] Deleted S3 object: {s3_key}')

        # ── Step 4: Delete the DynamoDB record ───────────────────────────
        table.delete_item(Key={'documentId': document_id})
        print(f'[delete] Deleted DynamoDB record for document {document_id}')

        return create_response(200, {'deleted': document_id})

    except Exception as e:
        print(f'[delete] Error: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
