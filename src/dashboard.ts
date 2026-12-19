import { z } from 'zod';

export const dashboardOperationSchema=z.object({
  intent:z.enum(['RECORD_SALE','RECORD_PURCHASE','RECORD_EXPENSE','RECORD_INCOME','RECORD_CUSTOMER_PAYMENT','RECORD_SUPPLIER_PAYMENT','ADD_STOCK','REMOVE_STOCK']),
  productName:z.string().trim().min(1).max(120).optional(),quantity:z.number().positive().max(1_000_000).optional(),
  unit:z.enum(['kg','g','l','ml','piece','packet','carton']).optional(),unitPrice:z.number().positive().max(10_000_000).optional(),
  paymentType:z.enum(['cash','credit']).optional(),customerName:z.string().trim().min(1).max(120).optional(),supplierName:z.string().trim().min(1).max(120).optional(),
  amount:z.number().positive().max(100_000_000).optional(),category:z.string().trim().min(1).max(80).optional(),description:z.string().trim().max(240).optional()
}).strict().superRefine((value,context)=>{
  const required=(key:keyof typeof value,present:boolean)=>{if(!present)context.addIssue({code:'custom',path:[key],message:`${String(key)} is required for ${value.intent}.`});};
  if(['RECORD_SALE','RECORD_PURCHASE','ADD_STOCK','REMOVE_STOCK'].includes(value.intent)){
    required('productName',Boolean(value.productName));required('quantity',value.quantity!==undefined);
  }
  if(value.intent==='RECORD_PURCHASE')required('paymentType',Boolean(value.paymentType));
  if(value.intent==='RECORD_SALE'&&value.paymentType==='credit')required('customerName',Boolean(value.customerName));
  if(value.intent==='RECORD_PURCHASE'&&value.paymentType==='credit')required('supplierName',Boolean(value.supplierName));
  if(['RECORD_EXPENSE','RECORD_INCOME'].includes(value.intent)){
    required('amount',value.amount!==undefined);required('category',Boolean(value.category));
  }
  if(value.intent==='RECORD_CUSTOMER_PAYMENT'){
    required('amount',value.amount!==undefined);required('customerName',Boolean(value.customerName));
  }
  if(value.intent==='RECORD_SUPPLIER_PAYMENT'){
    required('amount',value.amount!==undefined);required('supplierName',Boolean(value.supplierName));
  }
});
