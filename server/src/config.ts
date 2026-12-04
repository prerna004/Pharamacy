import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  sqlitePath: path.resolve(
    process.cwd(),
    process.env.SQLITE_PATH ?? (process.cwd().endsWith('server') ? '../data/pharma_os.db' : './data/pharma_os.db')
  ),
  databaseUrl: process.env.DATABASE_URL ?? '',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-jwt-secret-change-in-production-32chars',
  piiEncryptionKey:
    process.env.PII_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  webhookHmacSecret: process.env.WEBHOOK_HMAC_SECRET ?? 'dev-only-webhook-hmac-secret',
  aiProviderUrl: process.env.AI_PROVIDER_URL ?? '',
  aiApiKey: process.env.AI_API_KEY ?? '',
  aiModel: process.env.AI_MODEL ?? 'deepseek-chat',
  aiZdrEnabled: (process.env.AI_ZDR_ENABLED ?? 'true') === 'true',
  module6DataLakeUrl: process.env.MODULE6_DATALAKE_URL ?? '',
  module5ControlTowerUrl: process.env.MODULE5_CONTROL_TOWER_URL ?? '',
  vrsEndpointUrl: process.env.VRS_ENDPOINT_URL ?? '',
  whatsappCloudToken: process.env.WHATSAPP_CLOUD_TOKEN ?? '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
} as const;
