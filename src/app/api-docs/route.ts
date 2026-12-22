import { api } from '@/http/api';
import { apiDocument } from '@/http/docs';

// Same token check as every other API route.
export const GET = api(apiDocument);
