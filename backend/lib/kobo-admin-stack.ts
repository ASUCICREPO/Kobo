import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNode from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as sns from 'aws-cdk-lib/aws-sns';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { Aspects, Tags } from 'aws-cdk-lib';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import * as path from 'path';

export class KoboAdminStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    // ── CORS origin (pass via: cdk deploy -c frontendUrl=https://main.XXX.amplifyapp.com)
    const frontendUrl = (this.node.tryGetContext('frontendUrl') as string | undefined)
      ?? 'http://localhost:3000';
    const allowedOrigins = [frontendUrl, 'http://localhost:3000'].filter(
      (v, i, a) => a.indexOf(v) === i,   // deduplicate when frontendUrl IS localhost
    );

    // ── Architecture — pinned to ARM_64 for consistent performance/cost ───
    const lambdaArch = lambda.Architecture.ARM_64;

    // ── Project tags ────────────────────────────────────────────────────
    Tags.of(this).add('Project', 'KoboRAGAdmin');
    Tags.of(this).add('ManagedBy', 'CDK');

    // ── Cognito User Pool ───────────────────────────────────────────────
    const userPool = new cognito.UserPool(this, 'KoboAdminUserPool', {      userPoolName: 'kobo-admin-users',
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      passwordPolicy: {
        minLength: 8,
        requireDigits: true,
        requireLowercase: true,
        requireUppercase: true,
        requireSymbols: true,
      },
      mfa: cognito.Mfa.OFF,
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      email: cognito.UserPoolEmail.withCognito(),
    });

    const userPoolClient = new cognito.UserPoolClient(this, 'KoboAdminUserPoolClient', {      userPool,
      userPoolClientName: 'kobo-admin-web-client',
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
      generateSecret: false,
      // Prevent user enumeration: Cognito returns a generic success response
      // even when the email is not registered, so attackers cannot probe the user list.
      preventUserExistenceErrors: true,
    });

    // ── Cognito admin group ─────────────────────────────────────────────
    new cognito.CfnUserPoolGroup(this, 'KoboAdminGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'kobo-admin',
      description: 'Kobo RAG platform admins',
    });

    // ── S3 — Document storage ───────────────────────────────────────────
    // TODO: Restrict CORS origins to the Amplify URL once deployed.
    // When ready: cdk deploy -c frontendUrl=https://main.XXXX.amplifyapp.com
    const documentsBucket = new s3.Bucket(this, 'KoboAdminDocumentsBucket', {
      bucketName: `kobo-admin-documents-${this.account}-${this.region}`,
      enforceSSL: true,
      versioned: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.POST, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedOrigins,
          allowedHeaders: ['*'],
          maxAge: 3000,
        },
      ],
    });

    // ── DynamoDB — Documents table ──────────────────────────────────────
    const documentsTable = new dynamodb.Table(this, 'KoboAdminDocumentsTable', {
      tableName: 'KoboAdminDocuments',
      partitionKey: { name: 'documentId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
    });

    // GSI for "newest uploads first" on the Documents page
    documentsTable.addGlobalSecondaryIndex({
      indexName: 'UploadedAtIndex',
      partitionKey: { name: 'sector', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'uploadedAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ── DynamoDB — Settings table ───────────────────────────────────────
    const settingsTable = new dynamodb.Table(this, 'KoboAdminSettingsTable', {
      tableName: 'KoboAdminSettings',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
    });

    // ── DynamoDB — Sync Jobs table ──────────────────────────────────────
    const syncJobsTable = new dynamodb.Table(this, 'KoboAdminSyncJobsTable', {
      tableName: 'KoboAdminSyncJobs',
      partitionKey: { name: 'jobId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'ttl',
    });

    // ── SQS — Sync queue ────────────────────────────────────────────────
    const syncDLQ = new sqs.Queue(this, 'KoboSyncDLQ', {
      queueName: 'kobo-sync-dlq',
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    const syncQueue = new sqs.Queue(this, 'KoboSyncQueue', {
      queueName: 'kobo-sync-queue',
      visibilityTimeout: cdk.Duration.minutes(90),  // 6× ingest Lambda timeout (15 min)
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: {
        queue: syncDLQ,
        maxReceiveCount: 3,
      },
    });

    // ── S3 Vectors — kobo-rag-admin bucket (Custom Resource) ───────────
    const vectorBucketName = 'kobo-rag-admin';
    const vectorIndexName  = 'kobo-rag-bedrock-titan-1024';

    const s3VectorsPolicy = AwsCustomResourcePolicy.fromSdkCalls({
      resources: [
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}`,
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}/*`,
      ],
    });

    const vectorBucket = new AwsCustomResource(this, 'KoboRagAdminVectorBucket', {
      onCreate: {
        service: 'S3Vectors',
        action: 'CreateVectorBucket',
        parameters: { vectorBucketName },
        physicalResourceId: PhysicalResourceId.of(vectorBucketName),
        ignoreErrorCodesMatching: 'ConflictException',
      },
      // No onDelete — bucket is RETAINED on stack destroy.
      // To delete: first delete the index, then the bucket via CLI.
      policy: s3VectorsPolicy,
    });

    const vectorIndex = new AwsCustomResource(this, 'KoboRagAdminVectorIndex', {
      onCreate: {
        service: 'S3Vectors',
        action: 'CreateIndex',
        parameters: {
          vectorBucketName,
          indexName: vectorIndexName,
          dataType: 'float32',
          dimension: 1024,
          distanceMetric: 'cosine',
          metadataConfiguration: {
            nonFilterableMetadataKeys: ['text', 'heading'],
          },
        },
        physicalResourceId: PhysicalResourceId.of(`${vectorBucketName}-${vectorIndexName}`),
        ignoreErrorCodesMatching: 'ConflictException',
      },
      // No onDelete — index and bucket are retained on stack destroy.
      policy: s3VectorsPolicy,
    });
    vectorIndex.node.addDependency(vectorBucket);

    // ── S3 Vectors IAM — write policy (ingest + delete only) ────────────
    const s3VectorsWritePolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: [
        's3vectors:CreateVectorBucket',
        's3vectors:GetVectorBucket',
        's3vectors:CreateIndex',
        's3vectors:GetIndex',
        's3vectors:ListIndexes',
        's3vectors:PutVectors',
        's3vectors:DeleteVectors',
        's3vectors:ListVectors',
      ],
      resources: [
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}`,
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}/*`,
      ],
    });

    // ── S3 Vectors IAM — read-only policy (retrieve only) ───────────────
    const s3VectorsReadPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: [
        's3vectors:GetVectorBucket',
        's3vectors:GetIndex',
        's3vectors:ListIndexes',
        's3vectors:QueryVectors',
        's3vectors:GetVectors',
        's3vectors:ListVectors',
      ],
      resources: [
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}`,
        `arn:aws:s3vectors:${this.region}:${this.account}:bucket/${vectorBucketName}/*`,
      ],
    });

    const bedrockPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ['bedrock:InvokeModel'],
      resources: [
        `arn:aws:bedrock:${this.region}::foundation-model/amazon.titan-embed-text-v2:0`,
        `arn:aws:bedrock:${this.region}::foundation-model/amazon.rerank-v1:0`,
      ],
    });

    // bedrock:Rerank is required by the Bedrock Rerank API (bedrock-agent-runtime).
    // AWS does not support resource-level scoping for this action — Resource:* is mandatory.
    const bedrockRerankPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ['bedrock:Rerank'],
      resources: ['*'],
    });

    // ── Helper: create a Python Lambda ──────────────────────────────────
    const pythonLambda = (
      id: string,
      folder: string,
      timeout: cdk.Duration,
      environment: Record<string, string>,
    ) =>
      new lambda.Function(this, id, {
        runtime: lambda.Runtime.PYTHON_3_12,
        handler: 'index.lambda_handler',
        code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', folder)),
        timeout,
        architecture: lambdaArch,
        environment: {
          FRONTEND_URL: frontendUrl,   // used by create_response CORS header
          ...environment,
        },
      });

    // ── Lambda: list-documents ──────────────────────────────────────────
    const listDocumentsLambda = pythonLambda(
      'ListDocumentsLambda', 'list-documents', cdk.Duration.seconds(10),
      { TABLE_NAME: documentsTable.tableName },
    );
    documentsTable.grantReadData(listDocumentsLambda);

    // ── Lambda: get-upload-url ──────────────────────────────────────────
    const getUploadUrlLambda = pythonLambda(
      'GetUploadUrlLambda', 'get-upload-url', cdk.Duration.seconds(10),
      { BUCKET_NAME: documentsBucket.bucketName },
    );
    documentsBucket.grantPut(getUploadUrlLambda, 'documents/*');

    // ── Lambda: save-document-metadata ─────────────────────────────────
    const saveDocumentMetadataLambda = pythonLambda(
      'SaveDocumentMetadataLambda', 'save-document-metadata', cdk.Duration.seconds(10),
      { TABLE_NAME: documentsTable.tableName },
    );
    documentsTable.grantWriteData(saveDocumentMetadataLambda);

    // ── Lambda: delete-document ─────────────────────────────────────────
    const deleteDocumentLambda = pythonLambda(
      'DeleteDocumentLambda', 'delete-document', cdk.Duration.seconds(28),
      {
        TABLE_NAME:         documentsTable.tableName,
        BUCKET_NAME:        documentsBucket.bucketName,
        VECTOR_BUCKET_NAME: vectorBucketName,
        INDEX_NAME:         vectorIndexName,
      },
    );
    documentsBucket.grantDelete(deleteDocumentLambda, 'documents/*');
    documentsTable.grantReadWriteData(deleteDocumentLambda);  // needs GetItem to fetch s3Key before deleting
    deleteDocumentLambda.addToRolePolicy(s3VectorsWritePolicy);

    // ── Lambda: trigger-sync ────────────────────────────────────────────
    const triggerSyncLambda = pythonLambda(
      'TriggerSyncLambda', 'trigger-sync', cdk.Duration.seconds(10),
      {
        SYNC_QUEUE_URL:    syncQueue.queueUrl,
        SYNC_JOBS_TABLE:   syncJobsTable.tableName,
        DOCUMENTS_TABLE:   documentsTable.tableName,
      },
    );
    syncQueue.grantSendMessages(triggerSyncLambda);
    syncJobsTable.grantWriteData(triggerSyncLambda);
    documentsTable.grantReadData(triggerSyncLambda);

    // ── Lambda: sync-status ─────────────────────────────────────────────
    const syncStatusLambda = pythonLambda(
      'SyncStatusLambda', 'sync-status', cdk.Duration.seconds(10),
      { SYNC_JOBS_TABLE: syncJobsTable.tableName },
    );
    syncJobsTable.grantReadData(syncStatusLambda);

    // ── Lambda: get-settings ────────────────────────────────────────────
    const getSettingsLambda = pythonLambda(
      'GetSettingsLambda', 'get-settings', cdk.Duration.seconds(10),
      { TABLE_NAME: settingsTable.tableName },
    );
    settingsTable.grantReadData(getSettingsLambda);

    // ── Lambda: update-settings ─────────────────────────────────────────
    const updateSettingsLambda = pythonLambda(
      'UpdateSettingsLambda', 'update-settings', cdk.Duration.seconds(10),
      { TABLE_NAME: settingsTable.tableName },
    );
    settingsTable.grantWriteData(updateSettingsLambda);

    // ── Lambda: ingest (TypeScript — bundled with esbuild) ────────────────
    const ingestLambda = new lambdaNode.NodejsFunction(this, 'IngestLambda', {
      entry: path.join(__dirname, '..', 'src', 'lambda-ingest.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.minutes(15),
      memorySize: 512,
      architecture: lambdaArch,
      // reservedConcurrentExecutions removed — account concurrency headroom too low.
      // Double-processing is prevented by the conditional claim in lambda-ingest.ts
      // (syncStatus IN (PENDING, FAILED) condition before marking SYNCING).
      bundling: {
        minify: false,
        sourceMap: false,
        // Bundle everything — s3vectors is not in the Lambda runtime
        externalModules: [],
        nodeModules: ['@aws-sdk/client-s3vectors'],
      },
      environment: {
        DOCUMENTS_TABLE:    documentsTable.tableName,
        SYNC_JOBS_TABLE:    syncJobsTable.tableName,
        BUCKET_NAME:        documentsBucket.bucketName,
        VECTOR_BUCKET_NAME: vectorBucketName,
        INDEX_NAME:         vectorIndexName,
      },
    });
    documentsTable.grantReadWriteData(ingestLambda);
    syncJobsTable.grantReadWriteData(ingestLambda);
    documentsBucket.grantRead(ingestLambda, 'documents/*');
    ingestLambda.addToRolePolicy(s3VectorsWritePolicy);
    ingestLambda.addToRolePolicy(bedrockPolicy);

    // Wire SQS → ingest Lambda (one message per document, independent failure handling)
    ingestLambda.addEventSource(new SqsEventSource(syncQueue, {
      batchSize: 1,
      reportBatchItemFailures: true,
    }));

    // ── Lambda: retrieve (TypeScript — bundled with esbuild) ──────────────
    const retrieveLambda = new lambdaNode.NodejsFunction(this, 'RetrieveLambda', {
      entry: path.join(__dirname, '..', 'src', 'lambda-retrieve.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(28),
      memorySize: 256,
      architecture: lambdaArch,
      bundling: {
        minify: false,
        sourceMap: false,
        externalModules: [],
        nodeModules: ['@aws-sdk/client-s3vectors', '@aws-sdk/client-bedrock-agent-runtime'],
      },
      environment: {
        VECTOR_BUCKET_NAME:  vectorBucketName,
        INDEX_NAME:          vectorIndexName,
        FRONTEND_URL:        frontendUrl,
        RERANKER_MODEL_ARN:  `arn:aws:bedrock:${this.region}::foundation-model/amazon.rerank-v1:0`,
      },
    });
    retrieveLambda.addToRolePolicy(s3VectorsReadPolicy);  // read-only — cannot delete/write vectors
    retrieveLambda.addToRolePolicy(bedrockPolicy);
    retrieveLambda.addToRolePolicy(bedrockRerankPolicy);

    // ── API Gateway CloudWatch logging role (account-level one-time setup) ──
    const apiGatewayLoggingRole = new iam.Role(this, 'ApiGatewayCloudWatchRole', {
      assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonAPIGatewayPushToCloudWatchLogs'),
      ],
    });

    const apiGatewayAccount = new apigateway.CfnAccount(this, 'ApiGatewayAccount', {
      cloudWatchRoleArn: apiGatewayLoggingRole.roleArn,
    });

    // ── API Gateway ─────────────────────────────────────────────────────
    const apiLogGroup = new logs.LogGroup(this, 'KoboAdminApiLogs', {
      logGroupName: '/aws/apigateway/kobo-admin-api',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const api = new apigateway.RestApi(this, 'KoboAdminAPI', {
      restApiName: 'KoboAdminAPI',
      description: 'Kobo RAG Admin API',
      cloudWatchRole: false,
      defaultCorsPreflightOptions: {
        allowOrigins: allowedOrigins,
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: ['Content-Type', 'Authorization', 'X-Amz-Date', 'X-Api-Key'],
      },
      deployOptions: {
        stageName: 'prod',
        accessLogDestination: new apigateway.LogGroupLogDestination(apiLogGroup),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields(),
        loggingLevel: apigateway.MethodLoggingLevel.ERROR,
        dataTraceEnabled: false,
        metricsEnabled: true,
        throttlingRateLimit: 100,
        throttlingBurstLimit: 200,
      },
    });
    // Ensure account-level logging role is set before the stage is created
    api.node.addDependency(apiGatewayAccount);

    // ── Gateway Responses: attach CORS headers to authorizer-generated errors ──
    // Without this, when the Cognito Authorizer rejects an expired/invalid token
    // it returns a 401/403 with NO CORS headers. The browser then treats the
    // response as a network error ("Failed to fetch") instead of a 401, so the
    // frontend never sees the status code and cannot redirect to login.
    const corsHeadersForErrors: Record<string, string> = {
      'Access-Control-Allow-Origin':  `'${frontendUrl}'`,
      'Access-Control-Allow-Headers': "'Content-Type,Authorization,X-Amz-Date,X-Api-Key'",
    };

    api.addGatewayResponse('UnauthorizedCorsResponse', {
      type: apigateway.ResponseType.UNAUTHORIZED,          // 401 — expired/invalid token
      responseHeaders: corsHeadersForErrors,
      statusCode: '401',
    });

    api.addGatewayResponse('AccessDeniedCorsResponse', {
      type: apigateway.ResponseType.ACCESS_DENIED,         // 403 — authorizer denied
      responseHeaders: corsHeadersForErrors,
      statusCode: '403',
    });

    // Cognito authorizer
    const cognitoAuthorizer = new apigateway.CognitoUserPoolsAuthorizer(
      this,
      'KoboCognitoAuthorizer',
      {
        cognitoUserPools: [userPool],
        authorizerName: 'KoboAdminCognitoAuthorizer',
      },
    );

    const authOpts: apigateway.MethodOptions = {
      authorizer: cognitoAuthorizer,
      authorizationType: apigateway.AuthorizationType.COGNITO,
    };

    // /documents
    const documentsResource = api.root.addResource('documents');
    documentsResource.addMethod('GET',    new apigateway.LambdaIntegration(listDocumentsLambda),       authOpts);
    documentsResource.addMethod('POST',   new apigateway.LambdaIntegration(saveDocumentMetadataLambda), authOpts);

    // /documents/upload-url
    const uploadUrlResource = documentsResource.addResource('upload-url');
    uploadUrlResource.addMethod('POST', new apigateway.LambdaIntegration(getUploadUrlLambda), authOpts);

    // /documents/{id}
    const documentIdResource = documentsResource.addResource('{id}');
    documentIdResource.addMethod('DELETE', new apigateway.LambdaIntegration(deleteDocumentLambda), authOpts);

    // /sync
    const syncResource = api.root.addResource('sync');
    syncResource.addMethod('POST', new apigateway.LambdaIntegration(triggerSyncLambda), authOpts);

    // /sync/status
    const syncStatusResource = syncResource.addResource('status');
    syncStatusResource.addMethod('GET', new apigateway.LambdaIntegration(syncStatusLambda), authOpts);

    // /retrieve
    const retrieveResource = api.root.addResource('retrieve');
    retrieveResource.addMethod('POST', new apigateway.LambdaIntegration(retrieveLambda), authOpts);

    // /settings
    const settingsResource = api.root.addResource('settings');
    settingsResource.addMethod('GET', new apigateway.LambdaIntegration(getSettingsLambda),    authOpts);
    settingsResource.addMethod('PUT', new apigateway.LambdaIntegration(updateSettingsLambda), authOpts);

    // ── Alarms (task 17) ─────────────────────────────────────────────────
    const alarmTopic = new sns.Topic(this, 'KoboAlarmTopic', {
      topicName: 'kobo-admin-alarms',
    });

    // Enforce SSL — deny any publish that arrives over HTTP (satisfies AwsSolutions-SNS3)
    alarmTopic.addToResourcePolicy(new iam.PolicyStatement({
      effect: iam.Effect.DENY,
      principals: [new iam.AnyPrincipal()],
      actions: ['sns:Publish'],
      resources: [alarmTopic.topicArn],
      conditions: { Bool: { 'aws:SecureTransport': 'false' } },
    }));

    // 1. DLQ depth — fires when any sync message ends up in the dead-letter queue
    new cloudwatch.Alarm(this, 'DlqDepthAlarm', {
      alarmName: 'kobo-sync-dlq-messages',
      metric: syncDLQ.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'One or more sync messages reached the dead-letter queue',
    }).addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));

    // 2. Ingest Lambda errors
    new cloudwatch.Alarm(this, 'IngestErrorAlarm', {
      alarmName: 'kobo-ingest-lambda-errors',
      metric: ingestLambda.metricErrors({
        period: cdk.Duration.minutes(5),
        statistic: 'Sum',
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'Ingestion Lambda threw an unhandled error',
    }).addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));

    // 3. API 5XX errors
    new cloudwatch.Alarm(this, 'Api5xxAlarm', {
      alarmName: 'kobo-api-5xx-errors',
      metric: api.metricServerError({
        period: cdk.Duration.minutes(5),
        statistic: 'Sum',
      }),
      threshold: 5,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'API Gateway returned five or more 5XX errors in 5 minutes',
    }).addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));

    new cdk.CfnOutput(this, 'AlarmTopicArn', {
      value: alarmTopic.topicArn,
      description: 'SNS topic for CloudWatch alarms (subscribe an email to receive alerts)',
    });

    // ── CfnOutputs ──────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: api.url,
      description: 'Kobo Admin API Gateway URL',
    });
    new cdk.CfnOutput(this, 'UserPoolId', {
      value: userPool.userPoolId,
      description: 'Cognito User Pool ID',
    });
    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: userPoolClient.userPoolClientId,
      description: 'Cognito User Pool Client ID',
    });
    new cdk.CfnOutput(this, 'DocumentsBucketName', {
      value: documentsBucket.bucketName,
      description: 'S3 bucket for uploaded documents',
    });
    new cdk.CfnOutput(this, 'VectorBucketName', {
      value: vectorBucketName,
      description: 'S3 Vectors bucket for embeddings',
    });

    // ── cdk-nag suppressions ─────────────────────────────────────────────
    NagSuppressions.addStackSuppressions(this, [
      {
        id: 'AwsSolutions-IAM4',
        reason: 'ADR: Lambda basic execution role | Rationale: AWSLambdaBasicExecutionRole is minimal for CloudWatch logging | Alternative: Custom log policy (rejected — excessive boilerplate for identical outcome)',
      },
      {
        id: 'AwsSolutions-IAM5',
        reason: 'ADR: S3Vectors wildcard + bedrock:Rerank | Rationale: (1) S3Vectors SDK requires bucket/* ARN for index-level operations; no CDK L2 grant method exists. (2) bedrock:Rerank action does not support resource-level scoping in IAM — AWS requires Resource:* (see https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-prereq.html) | Alternative: Per-index ARNs for S3Vectors (rejected — index ARN not known until runtime); resource-level for bedrock:Rerank (not supported by AWS)',
      },
      {
        id: 'AwsSolutions-APIG2',
        reason: 'ADR: API request validation deferred | Rationale: Input validation handled inside Lambda handlers | Alternative: API Gateway request validators (deferred to Phase 3)',
      },
      {
        id: 'AwsSolutions-COG4',
        reason: 'ADR: Cognito authorizer | Rationale: CognitoUserPoolsAuthorizer validates JWT on every route | Alternative: Lambda authorizer (rejected — unnecessary complexity for this use case)',
      },
      {
        id: 'AwsSolutions-S1',
        reason: 'ADR: S3 access logging deferred | Rationale: Document access tracked via DynamoDB metadata | Alternative: S3 server access logs (deferred to Phase 3)',
      },
      {
        id: 'AwsSolutions-COG8',
        reason: 'ADR: Cognito Plus tier deferred | Rationale: Plus tier adds ~$0.05/MAU cost for advanced security monitoring; admin pool has <10 users | Alternative: Plus tier (deferred to Phase 3)',
      },
      {
        id: 'AwsSolutions-COG2',
        reason: 'ADR: MFA deferred | Rationale: Internal admin tool, single org, low attack surface | Alternative: MFA (deferred to Phase 3)',
      },
      {
        id: 'AwsSolutions-DDB3',
        reason: 'ADR: PITR on ephemeral tables | Rationale: Settings and SyncJobs tables hold non-critical UI preferences and transient job state — both have DESTROY removal policy | Alternative: PITR enabled (applied to KoboAdminDocuments table which holds critical data)',
      },
      {
        id: 'AwsSolutions-APIG3',
        reason: 'ADR: WAF deferred | Rationale: Internal admin UI with Cognito auth — not exposed to public internet traffic | Alternative: WAFv2 web ACL (deferred to Phase 3, adds ~$5/month base cost)',
      },
      {
        id: 'AwsSolutions-L1',
        reason: 'ADR: Node.js 22.x for ingestion/retrieval | Rationale: Ingestion and retrieval engines are existing TypeScript code, require Node.js runtime | Alternative: Python (rejected — would require full rewrite of tested retrieval pipeline)',
      },
      {
        id: 'AwsSolutions-SQS3',
        reason: 'ADR: SQS SSE-SQS managed | Rationale: Queue contains only job IDs, no PII or sensitive document content | Alternative: KMS key (deferred — added cost without security benefit for job IDs)',
      },
    ]);
  }
}
