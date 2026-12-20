import { format } from 'date-fns';
import type { Invoice, Quote } from '@/store';

const SHARE_BASE_URL = 'https://capturecrm.netlify.app';

export function buildQuoteShareUrl(userId: string, quoteId: string): string {
  return `${SHARE_BASE_URL}/quote/shared?uid=${encodeURIComponent(userId)}&id=${encodeURIComponent(quoteId)}`;
}

export function buildInvoiceShareUrl(userId: string, invoiceId: string): string {
  return `${SHARE_BASE_URL}/invoice/shared?uid=${encodeURIComponent(userId)}&id=${encodeURIComponent(invoiceId)}`;
}

/**
 * Normalizes a phone number into digits-only format expected by wa.me.
 * Defaults local Kenyan numbers (07xx / 01xx / 7xx / 1xx) to country code 254.
 */
export function normalizeWhatsAppPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;

  // Already includes Kenyan country code (254...)
  if (digits.startsWith('254') && digits.length >= 11 && digits.length <= 13) {
    return digits;
  }

  // Local Kenyan format with leading 0 (e.g. 0712345678 / 0112345678)
  if (digits.startsWith('0') && (digits.length === 10 || digits.length === 11)) {
    return `254${digits.slice(1)}`;
  }

  // Local Kenyan mobile without leading 0 (e.g. 712345678 / 112345678)
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    return `254${digits}`;
  }

  // International format with country code
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }

  return null;
}

function getFirstName(fullName?: string): string {
  const trimmed = (fullName || '').trim();
  if (!trimmed) return 'there';
  return trimmed.split(/\s+/)[0];
}

function formatReadableDate(dateStr?: string): string | null {
  if (!dateStr) return null;
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  try {
    return format(parsed, 'MMM d, yyyy');
  } catch {
    return dateStr;
  }
}

export function buildQuoteWhatsAppMessage(params: {
  quote: Quote;
  quoteNumber: string;
  studioName: string;
  shareUrl: string;
}): string {
  const { quote, quoteNumber, studioName, shareUrl } = params;
  const firstName = getFirstName(quote.clientName);
  const projectLabel = quote.projectTitle?.trim() || 'your session';
  const eventDate = formatReadableDate(quote.eventDate);

  const lines = [
    `Hello ${firstName},`,
    '',
    `Thank you for considering ${studioName}. Here is your quote for ${projectLabel} (${quoteNumber}):`,
    shareUrl,
  ];

  if (eventDate) {
    lines.push('', `Shoot Date: ${eventDate}`);
  }

  lines.push(
    '',
    'Please take a look and let me know which package works best for you or if you have any questions.',
    '',
    'Warm regards,',
    studioName
  );

  return lines.join('\n');
}

export function buildInvoiceWhatsAppMessage(params: {
  invoice: Invoice;
  invoiceNumber: string;
  clientName?: string;
  projectTitle?: string;
  studioName: string;
  shareUrl: string;
}): string {
  const { invoice, invoiceNumber, clientName, projectTitle, studioName, shareUrl } = params;
  const firstName = getFirstName(clientName);
  const projectLabel = projectTitle?.trim() || 'your booking';
  const balance = Math.max(0, (invoice.totalAmount || 0) - (invoice.amountPaid || 0));
  const dueDate = formatReadableDate(invoice.dueDate);
  const hasDiscount = !!(invoice.discountAmount && invoice.discountAmount > 0);

  if (invoice.status === 'paid' || balance === 0) {
    return [
      `Hello ${firstName},`,
      '',
      `Thank you for your payment! Here is your paid invoice for ${projectLabel} (${invoiceNumber}):`,
      shareUrl,
      '',
      'Warm regards,',
      studioName,
    ].join('\n');
  }

  const lines = [
    `Hello ${firstName},`,
    '',
    `Here is your invoice for ${projectLabel} (${invoiceNumber}):`,
    shareUrl,
    '',
  ];

  if (hasDiscount) {
    lines.push(`Discount Applied: – KES ${(invoice.discountAmount || 0).toLocaleString()}`);
  }

  lines.push(`Balance Due: KES ${balance.toLocaleString()}`);

  if (dueDate) {
    lines.push(`Due Date: ${dueDate}`);
  }

  lines.push(
    '',
    'Please let me know once you have had a chance to review it or if you have any questions.',
    '',
    'Warm regards,',
    studioName
  );

  return lines.join('\n');
}

export function buildQuoteWhatsAppPdfMessage(params: {
  quote: Quote;
  quoteNumber: string;
  studioName: string;
}): string {
  const { quote, quoteNumber, studioName } = params;
  const firstName = getFirstName(quote.clientName);
  const projectLabel = quote.projectTitle?.trim() || 'your session';
  const eventDate = formatReadableDate(quote.eventDate);

  const lines = [
    `Hello ${firstName},`,
    '',
    `Thank you for considering ${studioName}. Please find attached your quote PDF for ${projectLabel} (${quoteNumber}).`,
  ];

  if (eventDate) {
    lines.push('', `Shoot Date: ${eventDate}`);
  }

  lines.push(
    '',
    'Please take a look and let me know which package works best for you or if you have any questions.',
    '',
    'Warm regards,',
    studioName
  );

  return lines.join('\n');
}

export function buildInvoiceWhatsAppPdfMessage(params: {
  invoice: Invoice;
  invoiceNumber: string;
  clientName?: string;
  projectTitle?: string;
  studioName: string;
}): string {
  const { invoice, invoiceNumber, clientName, projectTitle, studioName } = params;
  const firstName = getFirstName(clientName);
  const projectLabel = projectTitle?.trim() || 'your booking';
  const balance = Math.max(0, (invoice.totalAmount || 0) - (invoice.amountPaid || 0));
  const dueDate = formatReadableDate(invoice.dueDate);
  const hasDiscount = !!(invoice.discountAmount && invoice.discountAmount > 0);

  if (invoice.status === 'paid' || balance === 0) {
    return [
      `Hello ${firstName},`,
      '',
      `Thank you for your payment! Please find attached your paid invoice PDF for ${projectLabel} (${invoiceNumber}).`,
      '',
      'Warm regards,',
      studioName,
    ].join('\n');
  }

  const lines = [
    `Hello ${firstName},`,
    '',
    `Please find attached your invoice PDF for ${projectLabel} (${invoiceNumber}).`,
    '',
  ];

  if (hasDiscount) {
    lines.push(`Discount Applied: – KES ${(invoice.discountAmount || 0).toLocaleString()}`);
  }

  lines.push(`Balance Due: KES ${balance.toLocaleString()}`);

  if (dueDate) {
    lines.push(`Due Date: ${dueDate}`);
  }

  lines.push(
    '',
    'Please let me know once you have had a chance to review it or if you have any questions.',
    '',
    'Warm regards,',
    studioName
  );

  return lines.join('\n');
}

export function canShareFilesNatively(file: File): boolean {
  if (typeof navigator === 'undefined') return false;
  try {
    return (
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}

export function triggerFileDownload(file: File): void {
  const objectUrl = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function triggerWhatsAppOpen(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string): {
  url: string;
  hasPhone: boolean;
} {
  const normalized = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message);
  if (normalized) {
    return {
      url: `https://wa.me/${normalized}?text=${encodedText}`,
      hasPhone: true,
    };
  }
  return {
    url: `https://wa.me/?text=${encodedText}`,
    hasPhone: false,
  };
}
