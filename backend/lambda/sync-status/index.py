import json
import os
import boto3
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
            'Access-Control-Allow-Origin': os.environ.get('FRONTEND_URL', 'http://localhost:3000'),
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Allow-Methods': 'GET,OPTIONS',
        },
        'body': json.dumps(body, cls=DecimalEncoder),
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
        table_name = os.environ.get('SYNC_JOBS_TABLE')
        if not table_name:
            return create_response(500, {'error': 'Internal server error'})

        table = dynamodb.Table(table_name)
        params = event.get('queryStringParameters') or {}
        job_id = params.get('jobId')

        if job_id:
            response = table.get_item(Key={'jobId': job_id})
            item = response.get('Item')
            if not item:
                return create_response(404, {'error': f'Sync job {job_id} not found'})
            return create_response(200, {
                'jobId':          item['jobId'],
                'status':         item.get('status'),
                'filesTotal':     item.get('filesTotal', 0),
                'filesProcessed': item.get('filesProcessed', 0),
                'createdAt':      item.get('createdAt'),
                'completedAt':    item.get('completedAt'),
                'errorMessage':   item.get('errorMessage'),
            })
        else:
            scan = table.scan(
                FilterExpression=Attr('status').is_in(['COMPLETED', 'COMPLETED_WITH_ERRORS']),
                ProjectionExpression='jobId, completedAt, filesTotal, filesProcessed, #s',
                ExpressionAttributeNames={'#s': 'status'},
            )
            items = scan.get('Items', [])
            if not items:
                return create_response(200, {'lastSync': None})
            items.sort(key=lambda x: x.get('completedAt', ''), reverse=True)
            return create_response(200, {'lastSync': items[0]})

    except Exception as e:
        print(f'Error fetching sync status: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
