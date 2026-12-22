import { z } from 'zod';

// Strict request schemas: unknown fields are rejected.
export const productRequest=z.object({
  name:z.string().trim().min(1).max(120),unit:z.enum(['kg','g','l','ml','piece','packet','carton']),
  sellPrice:z.number().positive().max(10_000_000).optional(),costPrice:z.number().positive().max(10_000_000).optional(),
  minimumStock:z.number().nonnegative().max(1_000_000).optional(),aliases:z.array(z.string().trim().min(1).max(80)).max(20).optional()
}).strict();
export const demoMessageRequest=z.object({text:z.string().trim().min(1).max(8_000),type:z.enum(['text','audio']).default('text'),messageId:z.string().max(200).optional()}).strict();
export const languageRequest=z.object({language:z.enum(['auto','ur','ur-Latn','pa','ps','sd','skr','bal','hi','en'])}).strict();
export const settingsRequest=z.object({preferredLanguage:z.enum(['auto','ur','ur-Latn','pa','ps','sd','skr','bal','hi','en']).optional(),allowNegativeStock:z.boolean().optional(),defaultPaymentType:z.enum(['cash','credit']).optional()}).strict().refine((value)=>Object.keys(value).length>0);
export const partyRequest=z.object({name:z.string().trim().min(1).max(120)}).strict();
export const productPatch=z.object({sellPrice:z.number().positive().optional(),costPrice:z.number().positive().optional(),minimumStock:z.number().nonnegative().optional(),aliases:z.array(z.string().trim().min(1).max(80)).max(20).optional()}).strict();
export const reverseRequest=z.object({reason:z.string().trim().min(3).max(240)}).strict();

const AUDIO_TYPES = ['audio/webm','audio/webm;codecs=opus','audio/ogg','audio/ogg;codecs=opus','audio/mp4','audio/mpeg','audio/wav','audio/aac'] as const;
export const demoVoiceRequest = (maxAudioBytes: number) => z.object({
  audioBase64: z.string().min(4).max(Math.ceil(maxAudioBytes * 4 / 3) + 16),
  mimeType: z.enum(AUDIO_TYPES)
}).strict();
