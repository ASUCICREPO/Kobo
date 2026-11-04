import json
import boto3
import os
from datetime import datetime, timezone

dynamodb = boto3.resource('dynamodb')

REQUIRED_FIELDS = ['documentId', 'filename', 'sector', 'setting', 'programme',
                   'docType', 'topics', 'year', 'source', 's3Key']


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
        table_name = os.environ.get('TABLE_NAME')
        if not table_name:
            raise ValueError('TABLE_NAME environment variable not set')

        body = json.loads(event.get('body', '{}'))

        # Validate required fields
        missing = [f for f in REQUIRED_FIELDS if not body.get(f)]
        if missing:
            return create_response(400, {'error': f'Missing required fields: {missing}'})

        table = dynamodb.Table(table_name)

        # Extract uploader from JWT claims
        claims = (event.get('requestContext', {})
                      .get('authorizer', {})
                      .get('claims', {}))
        uploaded_by = claims.get('email', 'unknown')

        item = {
            'documentId':  body['documentId'],
            'filename':    body['filename'],
            'sector':      body['sector'],
            'setting':     body['setting'],
            'programme':   body['programme'],
            'docType':     body['docType'],
            'topics':      body['topics'],
            'year':        body['year'],
            'source':      body['source'],
            's3Key':       body['s3Key'],
            'fileSize':    body.get('fileSize', 0),
            'uploadedBy':  uploaded_by,
            'uploadedAt':  datetime.now(timezone.utc).isoformat(),
            'syncStatus':  'PENDING',
        }

        table.put_item(Item=item)

        return create_response(201, {'document': item})

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error saving document metadata: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
