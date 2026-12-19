export const intents = [
  'ADD_PRODUCT', 'UPDATE_PRODUCT', 'CHECK_STOCK', 'ADD_STOCK', 'REMOVE_STOCK', 'RECORD_SALE', 'RECORD_PURCHASE',
  'RECORD_EXPENSE', 'RECORD_INCOME', 'CREATE_CUSTOMER', 'RECORD_CUSTOMER_PAYMENT',
  'CHECK_CUSTOMER_BALANCE', 'CREATE_SUPPLIER', 'RECORD_SUPPLIER_PAYMENT',
  'CHECK_SUPPLIER_BALANCE', 'GENERATE_REPORT', 'BUSINESS_QUERY',
  'REVERSE_LAST_TRANSACTION', 'CLARIFICATION_REQUIRED', 'UNKNOWN_INTENT'
] as const;

export type IntentName = typeof intents[number];
export type Language = 'ur' | 'ur-Latn' | 'pa' | 'ps' | 'sd' | 'skr' | 'bal' | 'hi' | 'en' | 'unknown';
export type Unit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'packet' | 'carton';
export type PaymentType = 'cash' | 'credit' | 'partial';
export type IntentLine = { productName: string; quantity: number; unit?: Unit; unitPrice?: number };

export interface IntentOutput {
  intent: IntentName;
  language: Language;
  productName?: string;
  quantity?: number;
  unit?: Unit;
  unitPrice?: number;
  discount?: number;
  partyType?: 'customer' | 'supplier';
  paymentType?: PaymentType;
  paidAmount?: number;
  customerName?: string;
  supplierName?: string;
  amount?: number;
  category?: string;
  description?: string;
  minimumStock?: number;
  costPrice?: number;
  aliases?: string[];
  lines?: IntentLine[];
  reportPeriod?: 'today' | 'week' | 'month' | 'all';
  confidence: number;
  missingFields: string[];
  requiresConfirmation: boolean;
  confirmationApproved?: boolean;
  confirmationType?: 'high_value_sale' | 'low_confidence' | 'reversal';
  transactionId?: string;
  reason?: string;
}

export interface IncomingMessage {
  providerMessageId: string;
  businessId: string;
  sender: string;
  phoneNumberId: string;
  type: 'text' | 'audio';
  text?: string;
  mediaId?: string;
  mimeType?: string;
  timestamp: string;
}

export interface SpeechResult {
  text: string;
  language: Language;
  confidence?: number;
}

export interface OutgoingMessage {
  to: string;
  text: string;
  audio?: Uint8Array;
  audioMimeType?: string;
  language: Language;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}

export class UserClarification extends Error {
  readonly code: string;
  readonly pending: Partial<IntentOutput>;
  constructor(message: string, code: string, pending: Partial<IntentOutput> = {}) {
    super(message);
    this.name = 'UserClarification';
    this.code = code;
    this.pending = pending;
  }
}
