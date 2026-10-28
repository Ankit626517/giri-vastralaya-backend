import { S3Client } from '@aws-sdk/client-s3';

import {
  getAwsAccessKeyId,
  getAwsRegion,
  getAwsSecretAccessKey,
} from './env.js';

export const s3Client = new S3Client({
  region: getAwsRegion(),
  credentials: {
    accessKeyId: getAwsAccessKeyId(),
    secretAccessKey: getAwsSecretAccessKey(),
  },
});

export default s3Client;
