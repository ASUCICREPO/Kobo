import json
import boto3
import os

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

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error fetching settings: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
