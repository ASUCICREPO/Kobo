#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { KoboAdminStack } from '../lib/kobo-admin-stack';

const app = new cdk.App();

new KoboAdminStack(app, 'KoboAdminStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'us-west-2',
  },
});
