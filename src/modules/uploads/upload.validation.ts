import { z } from 'zod';
import { UPLOAD_PURPOSES } from '../../common/constants/index.js';
import { objectIdSchema } from '../../common/validators/common.js';

export const uploadFieldsSchema = z
  .strictObject({
    purpose: z.enum(UPLOAD_PURPOSES),
    requestId: objectIdSchema.optional(),
  })
  .refine((data) => data.purpose === 'COLLECTION_PROOF' || data.requestId === undefined, {
    message: 'requestId is only allowed for COLLECTION_PROOF uploads',
    path: ['requestId'],
  })
  .refine((data) => data.purpose !== 'COLLECTION_PROOF' || data.requestId !== undefined, {
    message: 'requestId is required for COLLECTION_PROOF uploads',
    path: ['requestId'],
  });

export type UploadFields = z.infer<typeof uploadFieldsSchema>;
