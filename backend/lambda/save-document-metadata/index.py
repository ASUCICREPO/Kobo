import json
import os
import uuid
import re
import boto3
from datetime import datetime, timezone
from botocore.exceptions import ClientError

dynamodb = boto3.resource('dynamodb')

# documentId is generated server-side — NOT in this list.
# `folder` is optional (defaults to 'sector').
REQUIRED_FIELDS = ['filename', 'sector', 'setting', 'programme',
                   'docType', 'topics', 'year', 'source', 's3Key']

VALID_FOLDERS = {'sector', 'system'}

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


def lambda_handler(event, context):
    if not is_admin(event):
        return create_response(403, {'error': 'Forbidden'})

    try:
        table_name = os.environ.get('TABLE_NAME')
        if not table_name:
            return create_response(500, {'error': 'Internal server error'})

        body = json.loads(event.get('body', '{}'))

        missing = [f for f in REQUIRED_FIELDS if not body.get(f)]
        if missing:
            return create_response(400, {'error': f'Missing required fields: {missing}'})

        # Optional folder field: 'sector' (default) or 'system'.
        # 'system' documents appear in every retrieval result as the guaranteed floor.
        folder = body.get('folder', 'sector')
        if folder not in VALID_FOLDERS:
            return create_response(400, {'error': f'Invalid folder. Must be one of: {sorted(VALID_FOLDERS)}'})

        # Validate s3Key format — must have been built by the server in get-upload-url
        s3_key = body['s3Key']
        if not S3_KEY_PATTERN.match(s3_key):
            return create_response(400, {'error': 'Invalid s3Key format'})

        # Server-generated UUID — ignore any documentId the client may have sent
        document_id = str(uuid.uuid4())

        claims = (event.get('requestContext', {})
                      .get('authorizer', {})
                      .get('claims', {}))
        uploaded_by = claims.get('email', 'unknown')

        item = {
            'documentId':  document_id,
            'filename':    body['filename'],
            'folder':      folder,
            'sector':      body['sector'],
            'setting':     body['setting'],
            'programme':   body['programme'],
            'docType':     body['docType'],
            'topics':      body['topics'],
            'year':        body['year'],
            'source':      body['source'],
            's3Key':       s3_key,
            'fileSize':    body.get('fileSize', 0),
            'uploadedBy':  uploaded_by,
            'uploadedAt':  datetime.now(timezone.utc).isoformat(),
            'syncStatus':  'PENDING',
        }

        table = dynamodb.Table(table_name)
        table.put_item(
            Item=item,
            ConditionExpression='attribute_not_exists(documentId)',
        )

        return create_response(201, {'document': item})

    except ClientError as e:
        if e.response['Error']['Code'] == 'ConditionalCheckFailedException':
            return create_response(409, {'error': 'Document ID conflict — please retry'})
        print(f'Error saving document metadata: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
    except Exception as e:
        print(f'Error saving document metadata: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
