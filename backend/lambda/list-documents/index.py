import json
import boto3
import os
from decimal import Decimal

dynamodb = boto3.resource('dynamodb')


class DecimalEncoder(json.JSONEncoder):
    """Converts DynamoDB Decimal values to int or float for JSON serialisation."""
    def default(self, obj):
        if isinstance(obj, Decimal):
            return int(obj) if obj % 1 == 0 else float(obj)
        return super().default(obj)


def create_response(status_code: int, body: dict) -> dict:
    return {
        'statusCode': status_code,
        'headers': {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        },
        'body': json.dumps(body, cls=DecimalEncoder),
    }


def lambda_handler(event, context):
    try:
        table_name = os.environ.get('TABLE_NAME')
        if not table_name:
            raise ValueError('TABLE_NAME environment variable not set')

        table = dynamodb.Table(table_name)
        response = table.scan()
        items = response.get('Items', [])

        # Sort by uploadedAt descending (newest first)
        items.sort(key=lambda x: x.get('uploadedAt', ''), reverse=True)

        return create_response(200, {'documents': items, 'count': len(items)})

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error listing documents: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
