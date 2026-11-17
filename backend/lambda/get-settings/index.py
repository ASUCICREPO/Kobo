import json
import os
import boto3

dynamodb = boto3.resource('dynamodb')

DEFAULT_SETTINGS = {
    'theme':        'light',
    'textSize':     'medium',
    'fullName':     '',
    'email':        '',
    'organization': '',
    'role':         'Administrator',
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


def lambda_handler(event, context):
    if not is_admin(event):
        return create_response(403, {'error': 'Forbidden'})

    try:
        table_name = os.environ.get('TABLE_NAME')
        if not table_name:
            return create_response(500, {'error': 'Internal server error'})

        claims = (event.get('requestContext', {})
                      .get('authorizer', {})
                      .get('claims', {}))
        user_id = claims.get('sub', 'anonymous')

        table = dynamodb.Table(table_name)
        response = table.get_item(Key={'userId': user_id})
        item = response.get('Item', {})

        settings = {**DEFAULT_SETTINGS, **item}
        settings.pop('userId', None)

        return create_response(200, {'settings': settings})

    except Exception as e:
        print(f'Error fetching settings: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
