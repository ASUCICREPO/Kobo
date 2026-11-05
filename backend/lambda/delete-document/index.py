import json
import boto3
import os

dynamodb = boto3.resource('dynamodb')
s3 = boto3.client('s3')
s3vectors = boto3.client('s3vectors')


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
        table_name         = os.environ.get('TABLE_NAME')
        bucket_name        = os.environ.get('BUCKET_NAME')
        vector_bucket_name = os.environ.get('VECTOR_BUCKET_NAME')
        index_name         = os.environ.get('INDEX_NAME')

        if not all([table_name, bucket_name, vector_bucket_name, index_name]):
            raise ValueError('Missing required environment variables')

        document_id = event.get('pathParameters', {}).get('id')
        if not document_id:
            return create_response(400, {'error': 'Document ID is required'})

        table = dynamodb.Table(table_name)

        # ── Step 1: Fetch the document record ────────────────────────────
        response = table.get_item(Key={'documentId': document_id})
        item = response.get('Item')
        if not item:
            return create_response(404, {'error': f'Document {document_id} not found'})

        # ── Step 2: Delete vectors from S3 Vectors ───────────────────────
        # This is checked first because a failed vector deletion would leave
        # the document's chunks in the index — queries would still return
        # results from a "deleted" document.
        file_id = document_id.replace('.md', '')
        list_resp = s3vectors.list_vectors(
            vectorBucketName=vector_bucket_name,
            indexName=index_name,
            returnMetadata=False,
        )
        all_vectors = list_resp.get('vectors', [])
        doc_keys = [v['key'] for v in all_vectors if v['key'].startswith(f'{file_id}:')]

        if doc_keys:
            s3vectors.delete_vectors(
                vectorBucketName=vector_bucket_name,
                indexName=index_name,
                keys=doc_keys,
            )
            print(f'Deleted {len(doc_keys)} vector(s) for document {document_id}')
        else:
            print(f'No vectors found for document {document_id} — skipping vector deletion')

        # ── Step 3: Delete the file from S3 ─────────────────────────────
        s3.delete_object(Bucket=bucket_name, Key=item['s3Key'])
        print(f'Deleted S3 object: {item["s3Key"]}')

        # ── Step 4: Delete the DynamoDB record ──────────────────────────
        # This is last — if earlier steps fail, the record stays and the
        # admin can see the document is still present and retry.
        table.delete_item(Key={'documentId': document_id})
        print(f'Deleted DynamoDB record for document {document_id}')

        return create_response(200, {'deleted': document_id})

    except ValueError as e:
        return create_response(400, {'error': str(e)})
    except Exception as e:
        print(f'Error deleting document: {str(e)}')
        return create_response(500, {'error': f'Deletion failed: {str(e)}'})
