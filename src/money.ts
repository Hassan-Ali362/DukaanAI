const MONEY_RE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const SIGNED_MONEY_RE = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const QTY_RE = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const SIGNED_QTY_RE = /^-?(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;

export function moneyToPaisa(value: string | number): bigint {
  const text = String(value).trim();
  if (!MONEY_RE.test(text)) throw new Error('Money must be a non-negative amount with at most two decimal places.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
}

export function signedMoneyToPaisa(value:string|number):bigint{
  const text=String(value).trim();
  if(!SIGNED_MONEY_RE.test(text))throw new Error('Money value must have at most two decimal places.');
  const negative=text.startsWith('-');const unsigned=negative?text.slice(1):text;
  const [whole,fraction='']=unsigned.split('.');
  const amount=BigInt(whole)*100n+BigInt((fraction+'00').slice(0,2));
  return negative?-amount:amount;
}

export function paisaToMoney(value: bigint): string {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export function quantityToMilli(value: string | number): bigint {
  const text = String(value).trim();
  if (!QTY_RE.test(text)) throw new Error('Quantity must have at most three decimal places.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 1000n + BigInt((fraction + '000').slice(0, 3));
}

export function signedQuantityToMilli(value:string|number):bigint{
  const text=String(value).trim();
  if(!SIGNED_QTY_RE.test(text))throw new Error('Quantity must have at most three decimal places.');
  const negative=text.startsWith('-');const unsigned=negative?text.slice(1):text;
  const [whole,fraction='']=unsigned.split('.');
  const amount=BigInt(whole)*1000n+BigInt((fraction+'000').slice(0,3));
  return negative?-amount:amount;
}

export function milliToQuantity(value: bigint): string {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  const fraction = String(abs % 1000n).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${abs / 1000n}${fraction ? `.${fraction}` : ''}`;
}

export function lineTotalPaisa(pricePaisa: bigint, quantityMilli: bigint): bigint {
  if (pricePaisa <= 0n || quantityMilli <= 0n) throw new Error('Price and quantity must be greater than zero.');
  return (pricePaisa * quantityMilli + 500n) / 1000n;
}

export function moneyText(value: string | number | bigint): string {
  const paisa = typeof value === 'bigint' ? value : moneyToPaisa(value);
  const negative=paisa<0n;const absolute=negative?-paisa:paisa;
  const whole=new Intl.NumberFormat('en-PK',{maximumFractionDigits:0}).format(absolute/100n);
  return `PKR ${negative?'-':''}${whole}.${String(absolute%100n).padStart(2,'0')}`;
}

export function sumPaisa(values: Array<string | number | bigint>): bigint {
  return values.reduce<bigint>((sum, value) => sum + (typeof value === 'bigint' ? value : moneyToPaisa(value)), 0n);
}
