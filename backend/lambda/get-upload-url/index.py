import json
import boto3
import os
import re
import uuid

s3 = boto3.client('s3')

# Allowed upload extensions
ALLOWED_EXTENSIONS = {'.pdf', '.docx', '.xlsx', '.pptx', '.md', '.txt'}

# Max filename length
MAX_FILENAME_LENGTH = 255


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


def sanitize_filename(filename: str) -> str:
    """Strip path components and control characters, keep only the base filename."""
    # Remove path separators (path traversal guard)
    base = filename.replace('/', '').replace('\\', '').replace('..', '')
    # Remove control chars and anything outside printable ASCII
    base = re.sub(r'[^\x20-\x7E]', '', base).strip()
    return base


def lambda_handler(event, context):
    try:
        bucket_name = os.environ.get('BUCKET_NAME')
        if not bucket_name:
            raise ValueError('BUCKET_NAME environment variable not set')

        body = json.loads(event.get('body', '{}'))
        raw_filename = body.get('filename', '')
        content_type = body.get('contentType', 'application/octet-stream')

        if not raw_filename:
            return create_response(400, {'error': 'filename is required'})

        # Sanitize: strip path components to prevent traversal
        filename = sanitize_filename(raw_filename)
        if not filename:
            return create_response(400, {'error': 'Invalid filename'})
        if len(filename) > MAX_FILENAME_LENGTH:
            return create_response(400, {'error': 'Filename too long'})

        # Validate file extension
        ext = os.path.splitext(filename)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            return create_response(400, {
                'error': f'File type not allowed. Supported: {", ".join(sorted(ALLOWED_EXTENSIONS))}',
            })

        # Use a UUID prefix so two uploads of the same filename cannot overwrite each other
        unique_key = f'documents/{uuid.uuid4()}-{filename}'

        # Generate pre-signed PUT URL (5 minutes expiry)
        presigned_url = s3.generate_presigned_url(
            'put_object',
            Params={
                'Bucket': bucket_name,
                'Key': unique_key,
                'ContentType': content_type,
            },
            ExpiresIn=300,
        )

        return create_response(200, {
            'uploadUrl': presigned_url,
            's3Key': unique_key,
        })

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error generating upload URL: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
