import json
import os
import re
import uuid
import boto3
from botocore.config import Config

_region = os.environ['AWS_REGION']
# Explicitly use the regional S3 endpoint so presigned POST URLs never trigger
# a 307 redirect. A redirect invalidates the signature and causes CORS failures.
s3 = boto3.client(
    's3',
    region_name=_region,
    endpoint_url=f'https://s3.{_region}.amazonaws.com',
    config=Config(signature_version='s3v4'),
)

ALLOWED_EXTENSIONS = {'.md', '.txt'}
MAX_FILENAME_LENGTH = 255
MAX_FILE_SIZE_BYTES = 52_428_800  # 50 MB

CONTENT_TYPES = {
    '.md':  'text/markdown',
    '.txt': 'text/plain',
}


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


def sanitize_filename(filename: str) -> str:
    base = filename.replace('/', '').replace('\\', '').replace('..', '')
    base = re.sub(r'[^\x20-\x7E]', '', base).strip()
    return base


def lambda_handler(event, context):
    if not is_admin(event):
        return create_response(403, {'error': 'Forbidden'})

    try:
        bucket_name = os.environ.get('BUCKET_NAME')
        if not bucket_name:
            return create_response(500, {'error': 'Internal server error'})

        body = json.loads(event.get('body', '{}'))
        raw_filename = body.get('filename', '')

        if not raw_filename:
            return create_response(400, {'error': 'filename is required'})

        filename = sanitize_filename(raw_filename)
        if not filename:
            return create_response(400, {'error': 'Invalid filename'})
        if len(filename) > MAX_FILENAME_LENGTH:
            return create_response(400, {'error': 'Filename too long'})

        ext = os.path.splitext(filename)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            return create_response(400, {
                'error': f'File type not allowed. Supported: {", ".join(sorted(ALLOWED_EXTENSIONS))}',
            })

        content_type = CONTENT_TYPES[ext]
        unique_key = f'documents/{uuid.uuid4()}-{filename}'

        # generate_presigned_post enforces content-length-range server-side
        presigned = s3.generate_presigned_post(
            Bucket=bucket_name,
            Key=unique_key,
            Fields={'Content-Type': content_type},
            Conditions=[
                ['content-length-range', 1, MAX_FILE_SIZE_BYTES],
                {'Content-Type': content_type},
            ],
            ExpiresIn=300,
        )

        return create_response(200, {
            'uploadUrl': presigned['url'],
            'fields':    presigned['fields'],
            's3Key':     unique_key,
        })

    except Exception as e:
        print(f'Error generating upload URL: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
