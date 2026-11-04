import json
import boto3
import os

dynamodb = boto3.resource('dynamodb')

ALLOWED_FIELDS = {'theme', 'textSize', 'fullName', 'email', 'organization'}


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

        claims = (event.get('requestContext', {})
                      .get('authorizer', {})
                      .get('claims', {}))
        user_id = claims.get('sub', 'anonymous')

        # Only update allowed fields — never let the caller change role or userId
        updates = {k: v for k, v in body.items() if k in ALLOWED_FIELDS}
        if not updates:
            return create_response(400, {'error': 'No valid fields to update'})

        table = dynamodb.Table(table_name)

        # Build update expression
        expr_parts = [f'#{k} = :{k}' for k in updates]
        update_expr = 'SET ' + ', '.join(expr_parts)
        expr_names  = {f'#{k}': k for k in updates}
        expr_values = {f':{k}': v for k, v in updates.items()}

        table.update_item(
            Key={'userId': user_id},
            UpdateExpression=update_expr,
            ExpressionAttributeNames=expr_names,
            ExpressionAttributeValues=expr_values,
        )

        return create_response(200, {'updated': list(updates.keys())})

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error updating settings: {str(e)}')
        return create_response(500, {'error': 'Internal server error'})
