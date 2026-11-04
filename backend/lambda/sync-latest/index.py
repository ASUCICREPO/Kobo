import json
import boto3
import os
from decimal import Decimal
from boto3.dynamodb.conditions import Attr

dynamodb = boto3.resource('dynamodb')


class DecimalEncoder(json.JSONEncoder):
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
            'Access-Control-Allow-Methods': 'GET,OPTIONS',
        },
        'body': json.dumps(body, cls=DecimalEncoder),
    }


def lambda_handler(event, context):
    try:
        table_name = os.environ.get('SYNC_JOBS_TABLE')
        if not table_name:
            raise ValueError('SYNC_JOBS_TABLE not set')

        table = dynamodb.Table(table_name)

        # Scan for all COMPLETED jobs — find the most recent
        response = table.scan(
            FilterExpression=Attr('status').eq('COMPLETED'),
            ProjectionExpression='jobId, completedAt, filesTotal, filesProcessed',
        )

        items = response.get('Items', [])

        if not items:
            return create_response(200, {'lastSync': None})

        # Sort by completedAt descending, return latest
        items.sort(key=lambda x: x.get('completedAt', ''), reverse=True)
        latest = items[0]

        return create_response(200, {'lastSync': latest})

    except Exception as e:
        print(f'Error fetching latest sync: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
