import { PDFLoader } from "@/components/PDFLoader";
import React, { useState, useRef, useMemo } from 'react';
import { useStore, Payment, CollaboratorSplit } from '@/store';
import { formatReceiptNumber, formatInvoiceNumber, formatDocumentFilename, parseLineItemDescription } from '@/lib/documentNumbering';
import { getPhotographyName, sanitizePaymentDetails, formatCapitalizedName } from '@/lib/branding';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Trash2, Download, Edit, Eye, ArrowUpDown, ArrowUp, ArrowDown, Loader2, Search, X } from 'lucide-react';
import { format } from 'date-fns';
import { getResolvedTheme } from '@/lib/theme';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ConfirmDeleteDialog } from '@/components/ConfirmDeleteDialog';
import { formatPhoneNumber } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';

export function Payments() {

  const { payments, invoices, quotes, clients, projects, settings, addPayment, updatePayment, deletePayment, updateProject } = useStore();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewPayment, setPreviewPayment] = useState<Payment | null>(null);
  const [collaborators, setCollaborators] = useState<CollaboratorSplit[]>([]);
  const [sortField, setSortField] = useState<'date' | 'amount' | 'method'>('date');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [paymentToDelete, setPaymentToDelete] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  
  const [formData, setFormData] = useState({
    invoiceId: '',
    amount: 0,
    date: format(new Date(), 'yyyy-MM-dd'),
    method: 'mpesa' as Payment['method'],
    reference: '',
    allocations: {} as Record<number, number>,
  });

  const availableInvoices = invoices.filter(i => i.status !== 'paid' || i.id === formData.invoiceId);

  const handleOpenDialog = (payment?: Payment) => {
    if (payment) {
      setEditingPaymentId(payment.id);
      setFormData({
        invoiceId: payment.invoiceId,
        amount: payment.amount,
        date: payment.date,
        method: payment.method,
        reference: payment.reference || '',
        allocations: payment.allocations || {},
      });
      const invoice = invoices.find(i => i.id === payment.invoiceId);
      if (invoice) {
        const project = projects.find(p => p.id === invoice.projectId);
        setCollaborators(project?.collaborators || []);
      } else {
        setCollaborators([]);
      }
    } else {
      setEditingPaymentId(null);
      setFormData({
        invoiceId: '',
        amount: 0,
        date: format(new Date(), 'yyyy-MM-dd'),
        method: 'mpesa',
        reference: '',
    allocations: {} as Record<number, number>,
      });
      setCollaborators([]);
    }
    setIsDialogOpen(true);
  };

  const handleInvoiceSelect = (invoiceId: string) => {
    const invoice = invoices.find(i => i.id === invoiceId);
    if (invoice) {
      const balance = invoice.totalAmount - invoice.amountPaid;
      setFormData({ ...formData, invoiceId, amount: balance, allocations: {} });
      
      const project = projects.find(p => p.id === invoice.projectId);
      if (project) {
        setCollaborators(project.collaborators || []);
      } else {
        setCollaborators([]);
      }
    }
  };

  const addCollaborator = () => {
    setCollaborators([...collaborators, { id: crypto.randomUUID(), name: '', splitType: 'equal' }]);
  };

  const updateCollaborator = (id: string, field: keyof CollaboratorSplit, value: any) => {
    setCollaborators(collaborators.map(c => c.id === id ? { ...c, [field]: value } : c));
  };

  const removeCollaborator = (id: string) => {
    setCollaborators(collaborators.filter(c => c.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    try {
      if (editingPaymentId) {
        const updatedPayment: Partial<Payment> = {
          invoiceId: formData.invoiceId,
          amount: Number(formData.amount),
          date: formData.date,
          method: formData.method,
          reference: formData.reference,
          allocations: formData.allocations,
        };
        await updatePayment(editingPaymentId, updatedPayment);
        
        // Update project collaborators if they changed
        const invoice = invoices.find(i => i.id === formData.invoiceId);
        if (invoice) {
          const project = projects.find(p => p.id === invoice.projectId);
          if (project) {
            await updateProject(project.id, { collaborators });
          }
        }
        
        setIsDialogOpen(false);
        return;
      }

      const paymentId = crypto.randomUUID();
      const receiptNumber = formatReceiptNumber({ id: paymentId, date: formData.date });

      const newPayment: Payment = {
        id: paymentId,
        receiptNumber,
        invoiceId: formData.invoiceId,
        amount: Number(formData.amount),
        date: formData.date,
        method: formData.method,
        reference: formData.reference,
        allocations: formData.allocations,
      };
      
      await addPayment(newPayment);
      
      // Update project collaborators if they changed
      const invoice = invoices.find(i => i.id === formData.invoiceId);
      if (invoice) {
        const project = projects.find(p => p.id === invoice.projectId);
        if (project) {
          await updateProject(project.id, { collaborators });
        }
      }
      
      // Auto-generate receipt
      setTimeout(() => {
        generateReceipt(newPayment, 'download');
      }, 500);
      
      setIsDialogOpen(false);
    } catch (error) {
      console.error("Error saving payment:", error);
      alert("Failed to save payment. Please check your connection and try again.");
    }
  };

  const receiptRef = useRef<HTMLDivElement>(null);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  const generateReceipt = async (payment: Payment, mode: 'download' | 'preview' = 'download') => {
    if (mode === 'preview') {
      setPreviewPayment(payment);
      setIsPreviewOpen(true);
      return;
    }

    // PDF Download mode
    if (!receiptRef.current || isGeneratingPDF) {
       // If the receipt component isn't mounted yet, we mount it via preview first, 
       // but here we just preview and then the user can download. OR we can just open preview and let them download.
       setPreviewPayment(payment);
       setIsPreviewOpen(true);
       return;
    }
  };

  const handleDownloadPDF = async () => {
    if (!receiptRef.current || isGeneratingPDF || !previewPayment) return;
    
    setIsGeneratingPDF(true);
    const originalScrollPos = window.scrollY;
    window.scrollTo(0, 0);

    try {
      const element = receiptRef.current;
      const originalStyle = element.style.cssText;
      const originalClass = element.className;
      
      element.className = element.className.replace('mx-auto', '').replace('max-w-[760px]', '').replace('w-full', '').replace('pb-10', '') + ' pdf-export';
      element.style.width = '680px';
      element.style.minWidth = '680px';
      element.style.maxWidth = '680px';
      element.style.margin = '0px';
      element.style.padding = '0px';
      element.style.boxShadow = 'none';

      // Allow layout to recalculate
      await new Promise(resolve => setTimeout(resolve, 100));
      
      const invoice = invoices.find(i => i.id === previewPayment.invoiceId);
      const project = projects.find(p => p.id === invoice?.projectId);
      const linkedQuote = invoice?.quoteId ? quotes.find(q => q.id === invoice.quoteId) : undefined;
      const docTitle = project?.title || linkedQuote?.projectTitle;
      
      const htmlToImage = await import('html-to-image');
      const jsPDFModule = await import('jspdf');
      const jsPDF = ('default' in jsPDFModule ? jsPDFModule.default : jsPDFModule) as any;

      const dataUrl = await htmlToImage.toPng(element, { 
        quality: 1, 
        pixelRatio: 2,
        backgroundColor: '#FAF8F4',
        width: 680,
        style: {
          margin: '0',
          padding: '0',
          maxWidth: '680px',
          width: '680px',
          boxShadow: 'none',
        }
      });
      
      const pdfWidth = 210; // A4 width in mm
      const pdfHeightOriginal = (element.offsetHeight * pdfWidth) / 680;
      
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: [pdfWidth, pdfHeightOriginal]
      });

      pdf.addImage(dataUrl, "PNG", 0, 0, pdfWidth, pdfHeightOriginal);

      pdf.save(formatDocumentFilename('Receipt', docTitle, formatReceiptNumber(previewPayment)));
      
      element.style.cssText = originalStyle;
      element.className = originalClass;
    } catch (error) {
      console.error('Error generating PDF:', error);
    } finally {
      window.scrollTo(0, originalScrollPos);
      setIsGeneratingPDF(false);
    }
  };

  const handleSort = (field: 'date' | 'amount' | 'method') => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const sortedPayments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return [...payments]
      .filter((payment) => {
        if (!query) return true;
        const invoice = invoices.find((i) => i.id === payment.invoiceId);
        const project = projects.find((p) => p.id === invoice?.projectId);
        const client = clients.find((c) => c.id === invoice?.clientId);
        const linkedQuote = invoice?.quoteId ? quotes.find((q) => q.id === invoice.quoteId) : undefined;

        const receiptNo = formatReceiptNumber(payment).toLowerCase();
        const invoiceNo = invoice ? formatInvoiceNumber(invoice, linkedQuote, quotes).toLowerCase() : '';
        const clientName = (client?.name || '').toLowerCase();
        const projectTitle = (project?.title || '').toLowerCase();
        const reference = (payment.reference || '').toLowerCase();
        const method = payment.method.toLowerCase();
        const amountStr = String(payment.amount);
        const dateLabel = payment.date ? format(new Date(payment.date), 'MMM d, yyyy').toLowerCase() : '';

        return (
          receiptNo.includes(query) ||
          invoiceNo.includes(query) ||
          clientName.includes(query) ||
          projectTitle.includes(query) ||
          reference.includes(query) ||
          method.includes(query) ||
          amountStr.includes(query) ||
          dateLabel.includes(query)
        );
      })
      .sort((a, b) => {
        let comparison = 0;
        if (sortField === 'date') {
          const dateA = new Date(a.date).getTime();
          const dateB = new Date(b.date).getTime();
          comparison = dateA - dateB;
        } else if (sortField === 'amount') {
          comparison = a.amount - b.amount;
        } else if (sortField === 'method') {
          comparison = a.method.localeCompare(b.method);
        }

        if (comparison === 0) {
          return b.id.localeCompare(a.id);
        }

        return sortDirection === 'asc' ? comparison : -comparison;
      });
  }, [payments, invoices, projects, clients, quotes, searchQuery, sortField, sortDirection]);

  return (
    <div className="space-y-6">
      <PDFLoader isGenerating={isGeneratingPDF} />
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-semibold tracking-tight">Payments & Receipts</h2>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <div className="relative w-full sm:w-[270px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              type="text"
              placeholder="Search receipt #, client, project, or ref..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-8 w-full"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear payment search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <Button onClick={() => handleOpenDialog()} className="bg-primary text-primary-foreground hover:bg-primary/90 w-full sm:w-auto shrink-0">
            <Plus className="w-4 h-4 mr-2" />
            Record Payment
          </Button>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingPaymentId ? 'Edit Payment' : 'Record New Payment'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="invoice">Invoice</Label>
                <Select
                  value={formData.invoiceId}
                  onValueChange={handleInvoiceSelect}
                  required
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select an unpaid invoice" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableInvoices.length === 0 ? (
                      <SelectItem value="none" disabled>No available invoices</SelectItem>
                    ) : (
                      availableInvoices.map((invoice) => {
                        const project = projects.find(p => p.id === invoice.projectId);
                        const client = clients.find(c => c.id === invoice.clientId);
                        const balance = invoice.totalAmount - invoice.amountPaid;
                        // If editing, the balance should technically include the current payment amount back, 
                        // but for simplicity we'll just show the current balance.
                        const invNumber = formatInvoiceNumber(invoice, quotes.find(q => q.id === invoice.quoteId), quotes);
                        return (
                          <SelectItem key={invoice.id} value={invoice.id}>
                            {invNumber} · {client?.name} - {project?.title} (Bal: KES {balance.toLocaleString()})
                          </SelectItem>
                        );
                      })
                    )}
                  </SelectContent>
                </Select>
              </div>
              
              {formData.invoiceId ? (() => {
                const selectedInvoice = invoices.find(i => i.id === formData.invoiceId);
                return (
                  <div className="space-y-4 bg-muted/30 p-4 rounded-lg">
                    <h4 className="font-medium text-sm">Package Allocations</h4>
                    {selectedInvoice?.lineItems.map((item: any, idx: number) => (
                      <div key={idx} className="flex items-center gap-4">
                        <div className="flex-1">
                          <Label className="text-xs text-muted-foreground line-clamp-1">{item.description}</Label>
                          <div className="text-sm font-medium">KES {(item.price || 0).toLocaleString()}</div>
                        </div>
                        <div className="w-1/3">
                          <Input
                            type="number"
                            min="0"
                            max={item.price || 0}
                            placeholder="0"
                            value={formData.allocations?.[idx] ?? ''}
                            onChange={(e) => {
                              const val = e.target.value ? Number(e.target.value) : 0;
                              const newAllocations = { ...(formData.allocations || {}), [idx]: val };
                              const totalAmount = Object.values(newAllocations).reduce((acc: any, curr: any) => acc + curr, 0);
                              setFormData({ ...formData, allocations: newAllocations, amount: totalAmount });
                            }}
                          />
                        </div>
                      </div>
                    ))}
                    <div className="pt-2 border-t">
                      <div className="flex justify-between items-center">
                        <span className="font-medium">Total Payment Amount</span>
                        <span className="font-bold text-lg">KES {formData.amount.toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                );
              })() : (
                <div className="space-y-2">
                  <Label htmlFor="amount">Amount (KES)</Label>
                  <Input
                    id="amount"
                    type="number"
                    min="1"
                    value={formData.amount || ''}
                    disabled
                    placeholder="Select an invoice first"
                    required
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="date">Date</Label>
                  <Input
                    id="date"
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="method">Payment Method</Label>
                  <Select
                    value={formData.method}
                    onValueChange={(value: any) => setFormData({ ...formData, method: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mpesa">M-Pesa</SelectItem>
                      <SelectItem value="bank">Bank Transfer</SelectItem>
                      <SelectItem value="paypal">PayPal</SelectItem>
                      <SelectItem value="cash">Cash</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {formData.method !== 'cash' && (
                <div className="space-y-2">
                  <Label htmlFor="reference">Reference / M-Pesa Code</Label>
                  <Input
                    id="reference"
                    value={formData.reference}
                    onChange={(e) => setFormData({ ...formData, reference: e.target.value })}
                    placeholder={formData.method === 'mpesa' ? 'e.g. QWE123RTY4' : 'Transaction Reference'}
                  />
                </div>
              )}

              {formData.invoiceId && (
                <div className="space-y-4 pt-4 border-t">
                  <div className="flex justify-between items-center">
                    <Label>Payment Split (Optional)</Label>
                    <Button type="button" variant="outline" size="sm" onClick={addCollaborator}>
                      <Plus className="w-4 h-4 mr-2" />
                      Add Split
                    </Button>
                  </div>
                  {collaborators.length > 0 && (
                    <div className="space-y-3 pt-2">
                      {collaborators.map((collab) => (
                        <div key={collab.id} className="flex flex-col gap-3 bg-slate-50 p-3 rounded-md border">
                          {collab.splitType !== 'transport' && (
                            <div className="flex items-center gap-2">
                              <div className="flex-1">
                                <Input
                                  placeholder="Name"
                                  value={collab.name}
                                  onChange={(e) => updateCollaborator(collab.id, 'name', e.target.value)}
                                  required
                                />
                              </div>
                              <div className="flex-1">
                                <Select
                                value={collab.role || ''}
                                onValueChange={(value: any) => updateCollaborator(collab.id, 'role', value)}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Role" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="Lead Photographer">Lead Photographer</SelectItem>
                                  <SelectItem value="Assistant Photographer">Assistant Photographer</SelectItem>
                                  <SelectItem value="Videographer">Videographer</SelectItem>
                                  <SelectItem value="Assistant Videographer">Assistant Videographer</SelectItem>
                                  <SelectItem value="Drone Pilot">Drone Pilot</SelectItem>
                                  <SelectItem value="Editor">Editor</SelectItem>
                                  <SelectItem value="Colorist">Colorist</SelectItem>
                                  <SelectItem value="Makeup Artist">Makeup Artist</SelectItem>
                                  <SelectItem value="Stylist">Stylist</SelectItem>
                                  <SelectItem value="Lighting Assistant">Lighting Assistant</SelectItem>
                                  <SelectItem value="Production Assistant">Production Assistant</SelectItem>
                                  <SelectItem value="Audio Technician">Audio Technician</SelectItem>
                                  <SelectItem value="Director">Director</SelectItem>
                                  <SelectItem value="Producer">Producer</SelectItem>
                                  <SelectItem value="Other">Other</SelectItem>
                                </SelectContent>
                              </Select>
                              </div>
                              <Button type="button" variant="ghost" size="icon" className="shrink-0 text-slate-500 hover:text-destructive" onClick={() => removeCollaborator(collab.id)}>
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="w-32 shrink-0">
                              <Select
                                value={collab.splitType}
                                onValueChange={(value: any) => updateCollaborator(collab.id, 'splitType', value)}
                              >
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="equal">Equal</SelectItem>
                                  <SelectItem value="percentage">%</SelectItem>
                                  <SelectItem value="fixed">Fixed Amount</SelectItem>
                                  <SelectItem value="transport">Transport Expense</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            {(collab.splitType === 'percentage' || collab.splitType === 'fixed' || collab.splitType === 'transport') && (
                              <div className="w-24 shrink-0">
                                <Input
                                  type="number"
                                  placeholder={collab.splitType === 'percentage' ? '%' : 'Amount'}
                                  min="0"
                                  max={collab.splitType === 'percentage' ? "100" : undefined}
                                  step={collab.splitType === 'percentage' ? "0.01" : "1"}
                                  value={collab.splitType === 'percentage' ? (collab.percentage || '') : (collab.amount || '')}
                                  onChange={(e) => {
                                    if (collab.splitType === 'percentage') {
                                      updateCollaborator(collab.id, 'percentage', Number(e.target.value));
                                    } else {
                                      updateCollaborator(collab.id, 'amount', Number(e.target.value));
                                    }
                                  }}
                                  required
                                />
                              </div>
                            )}
                            {collab.splitType === 'transport' && (
                              <div className="flex-1 min-w-[150px]">
                                <Input
                                  placeholder="e.g. Studio to Event Venue"
                                  value={collab.description || ''}
                                  onChange={(e) => updateCollaborator(collab.id, 'description', e.target.value)}
                                />
                              </div>
                            )}
                            {collab.splitType === 'transport' && (
                              <Button type="button" variant="ghost" size="icon" className="shrink-0 text-slate-500 hover:text-destructive ml-auto" onClick={() => removeCollaborator(collab.id)}>
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end space-x-2 pt-4">
                <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" className="bg-accent text-accent-foreground hover:bg-accent/90" disabled={!formData.invoiceId}>
                  {editingPaymentId ? 'Update Payment' : 'Save Payment'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={isPreviewOpen} onOpenChange={setIsPreviewOpen}>
          <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Receipt Preview</DialogTitle>
            </DialogHeader>
            {previewPayment && (
              <div className="w-full bg-[#FAF8F4] overflow-x-auto">
                <style dangerouslySetInnerHTML={{ __html: `
                  .receipt-root {
                    --cream: #FAF8F4;
                    --warm-white: #F5F2EC;
                    --gold: #B8965A;
                    --gold-light: #D4AC6E;
                    --ink: #1C1C1C;
                    --ink-mid: #3A3A3A;
                    --ink-soft: #888880;
                    --rule: #DDD8CE;
                    --green: #2E7D52;
                    --green-bg: #E8F4EC;
                    --green-border: #A8D8B4;
                    --green-ink: #164E32;
                    --discount-bg: #F1F7F3;
                    background: var(--cream);
                    color: var(--ink);
                    font-family: 'Poppins', sans-serif;
                    font-weight: 300;
                    line-height: 1.6;
                    text-align: left;
                  }
                  .receipt-root.theme-modern {
                    --cream: #FFFFFF;
                    --warm-white: #F8FAFC;
                    --gold: #3B82F6;
                    --gold-light: #60A5FA;
                    --ink: #0F172A;
                    --ink-mid: #334155;
                    --ink-soft: #64748B;
                    --rule: #E2E8F0;
                    --green: #22C55E;
                    --green-bg: #DCFCE7;
                    --green-border: #86EFAC;
                    --green-ink: #166534;
                    --discount-bg: #F0FDF4;
                    font-family: 'Poppins', sans-serif;
                  }
                  .receipt-root.theme-modern .header { align-items: flex-end; padding-bottom: 24px; border-bottom: 2px solid var(--rule); }
                  .receipt-root.theme-modern .studio-name { font-family: 'Poppins', sans-serif; font-weight: 700; letter-spacing: -0.5px; text-transform: none; font-size: 24px; }
                  .receipt-root.theme-modern .receipt-label { font-family: 'Poppins', sans-serif; font-weight: 800; font-size: 32px; letter-spacing: -1px; margin-bottom: 4px; }
                  .receipt-root.theme-modern .receipt-label em { font-style: normal; color: var(--gold); }
                  .receipt-root.theme-modern .meta-wrap { background: var(--warm-white); border-radius: 8px; border: 1px solid var(--rule); padding: 16px; margin-bottom: 40px; }
                  .receipt-root.theme-modern .meta-block { padding: 12px; border: none; }
                  .receipt-root.theme-modern .meta-block.accent { border-left: 2px solid var(--gold); }
                  .receipt-root.theme-modern .items-table { outline: 1px solid var(--rule); border-radius: 8px; overflow: hidden; margin-bottom: 32px; }
                  .receipt-root.theme-modern .items-table thead tr { background: var(--warm-white); border-bottom: 1px solid var(--rule); }
                  .receipt-root.theme-modern .items-table tbody tr { border-bottom: 1px solid var(--rule); }
                  .receipt-root.theme-modern .items-table thead th { padding: 16px 20px; }
                  .receipt-root.theme-modern .items-table tbody td { padding: 16px 20px; }
                  .receipt-root.theme-modern .item-name { font-family: 'Poppins', sans-serif; font-weight: 600; font-size: 14px; }
                  .receipt-root.theme-modern .items-table tbody td:last-child { font-family: 'Poppins', sans-serif; font-weight: 600; }
                  .receipt-root.theme-modern .totals-block { border-top: 2px solid var(--rule); }
                  .receipt-root.theme-modern .totals-row.amount-paid { font-family: 'Poppins', sans-serif; font-weight: 700; font-size: 20px; }
                  .receipt-root.theme-modern .paid-stamp { border-radius: 99px; border-width: 2px; }
                  .receipt-root.theme-minimal {
                    --cream: #FFFFFF;
                    --warm-white: #F0F0F0;
                    --gold: #000000;
                    --gold-light: #333333;
                    --ink: #000000;
                    --ink-mid: #222222;
                    --ink-soft: #666666;
                    --rule: #000000;
                    --green: #000000;
                    --green-bg: #FAFAFA;
                    --green-border: #E5E5E5;
                    --green-ink: #000000;
                    --discount-bg: #F5F5F5;
                    font-family: 'Poppins', sans-serif;
                  }
                  .receipt-root.theme-minimal .header { flex-direction: column; border-bottom: none; gap: 24px; padding-bottom: 0; margin-bottom: 48px; }
                  .receipt-root.theme-minimal .header-right { text-align: left; }
                  .receipt-root.theme-minimal .receipt-label { font-family: 'Poppins', sans-serif; font-weight: 400; font-size: 24px; text-transform: uppercase; letter-spacing: 4px; margin-bottom: 8px;}
                  .receipt-root.theme-minimal .receipt-label em { font-style: normal; font-weight: 700; color: var(--ink); }
                  .receipt-root.theme-minimal .header-left .studio-name { font-weight: 700; margin-bottom: 0; color: var(--ink); }
                  .receipt-root.theme-minimal .meta-wrap { grid-template-columns: 1fr 1fr; border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule); padding: 24px 0; gap: 24px; margin-bottom: 48px; }
                  .receipt-root.theme-minimal .meta-block, .receipt-root.theme-minimal .meta-block.accent { border: none; padding: 0; background: transparent; }
                  .receipt-root.theme-minimal .meta-line { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; text-align: right; }
                  .receipt-root.theme-minimal .meta-line strong { flex-shrink: 0; text-align: left; }
                  .receipt-root.theme-minimal .items-table { border-top: 1px solid var(--ink); border-bottom: 1px solid var(--ink); }
                  .receipt-root.theme-minimal .items-table thead tr { border-bottom: 1px solid var(--ink); }
                  .receipt-root.theme-minimal .items-table thead th { font-weight: 700; color: var(--ink); }
                  .receipt-root.theme-minimal .items-table tbody tr { border-bottom: 1px solid var(--rule); }
                  .receipt-root.theme-minimal .items-table thead th { padding: 12px 16px; }
                  .receipt-root.theme-minimal .items-table tbody td { padding: 12px 16px; }
                  .receipt-root.theme-minimal .item-name { font-family: 'Poppins', sans-serif; font-weight: 700; text-transform: uppercase; font-size: 12px; }
                  .receipt-root.theme-minimal .items-table tbody td:last-child { font-family: 'Poppins', sans-serif; }
                  .receipt-root.theme-minimal .totals-block { border-top: none; }
                  .receipt-root.theme-minimal .totals-row.amount-paid { border-top: 1px solid var(--ink); border-bottom: 1px double var(--ink); border-left: none; padding: 12px 0; margin-top: 8px; font-weight: 700; font-size: 16px; font-family: 'Poppins', sans-serif; background: transparent; }
                  .receipt-root.theme-minimal .paid-stamp { border-radius: 0; box-shadow: none; border-width: 1px; color: var(--ink); background: transparent; }
                  .receipt-root.theme-minimal .paid-stamp::before { display: none; }

                  .receipt-root * { box-sizing: border-box; }

                  .receipt-root .page {
                    max-width: 680px;
                    margin: 0 auto;
                    padding: 64px 48px 80px;
                    position: relative;
                  }

                  /* ── HEADER ── */
                  .receipt-root .header {
                    display: flex;
                    justify-content: space-between;
                    align-items: flex-start;
                    padding-bottom: 36px;
                    border-bottom: 1px solid var(--rule);
                    margin-bottom: 36px;
                    margin-top: 0;
                  }

                  .receipt-root .studio-name {
                    font-family: 'Poppins', sans-serif;
                    font-size: 20px;
                    font-weight: 400;
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    color: var(--ink);
                    margin-bottom: 4px;
                  }

                  .receipt-root .studio-tagline {
                    font-size: 10px;
                    font-weight: 400;
                    letter-spacing: 2px;
                    text-transform: uppercase;
                    color: var(--gold);
                  }

                  .receipt-root .header-right { text-align: right; }

                  .receipt-root .receipt-label {
                    font-family: 'Poppins', sans-serif;
                    font-size: 40px;
                    font-weight: 300;
                    color: var(--ink);
                    line-height: 1;
                    letter-spacing: -1px;
                  }

                  .receipt-root .receipt-label em {
                    font-style: italic;
                    color: var(--gold);
                  }

                  .receipt-root .receipt-number {
                    font-size: 11px;
                    font-weight: 500;
                    letter-spacing: 2px;
                    color: var(--ink-soft);
                    margin-top: 6px;
                  }

                  /* ── PAID STAMP ── */
                  .receipt-root .paid-stamp {
                    display: inline-flex;
                    align-items: center;
                    gap: 8px;
                    margin-top: 10px;
                    padding: 5px 16px;
                    background: var(--green-bg);
                    border: 1px solid var(--green-border);
                    font-size: 10px;
                    font-weight: 600;
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    color: var(--green);
                  }

                  .receipt-root .paid-stamp::before {
                    content: '✓';
                    font-size: 12px;
                    font-weight: 700;
                  }

                  /* ── META ── */
                  .receipt-root .meta-wrap {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 20px;
                    margin-bottom: 44px;
                  }

                  .receipt-root .meta-block {
                    padding: 20px 24px;
                    background: var(--warm-white);
                    border-left: 3px solid var(--rule);
                  }

                  .receipt-root .meta-block.accent { border-left-color: var(--gold); }

                  .receipt-root .meta-block-title {
                    font-size: 9px;
                    font-weight: 600;
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    color: var(--ink-soft);
                    margin-bottom: 10px;
                  }

                  .receipt-root .meta-line {
                    font-size: 13px;
                    color: var(--ink-mid);
                    font-weight: 300;
                    line-height: 1.85;
                  }

                  .receipt-root .meta-line strong {
                    font-weight: 500;
                    color: var(--ink);
                  }

                  /* ── SECTION LABEL ── */
                  .receipt-root .section-label {
                    font-size: 10px;
                    font-weight: 600;
                    letter-spacing: 3.5px;
                    text-transform: uppercase;
                    color: var(--ink-soft);
                    display: flex;
                    align-items: center;
                    gap: 14px;
                    margin-bottom: 16px;
                  }

                  .receipt-root .section-label::after {
                    content: '';
                    flex: 1;
                    height: 1px;
                    background: var(--rule);
                  }

                  /* ── LINE ITEMS ── */
                  .receipt-root .items-table {
                    width: 100%;
                    border-collapse: collapse;
                    margin-bottom: 0;
                  }

                  .receipt-root .items-table thead tr {
                    border-bottom: 1px solid var(--ink);
                  }

                  .receipt-root .items-table thead th {
                    font-size: 9px;
                    font-weight: 600;
                    letter-spacing: 2.5px;
                    text-transform: uppercase;
                    color: var(--ink-soft);
                    padding: 0 0 10px;
                    text-align: left;
                  }

                  .receipt-root .items-table thead th:last-child { text-align: right; }

                  .receipt-root .items-table tbody tr {
                    border-bottom: 1px solid var(--rule);
                  }

                  .receipt-root .items-table tbody tr:last-child { border-bottom: none; }

                  .receipt-root .items-table tbody td {
                    padding: 13px 0;
                    font-size: 13.5px;
                    color: var(--ink-mid);
                    font-weight: 300;
                    vertical-align: top;
                  }

                  .receipt-root .items-table tbody td:last-child {
                    text-align: right;
                    font-weight: 400;
                    color: var(--ink);
                  }

                  .receipt-root .item-name {
                    font-weight: 500;
                    color: var(--ink);
                    margin-bottom: 2px;
                  }

                  .receipt-root .item-desc {
                    font-size: 12px;
                    color: var(--ink-soft);
                    line-height: 1.5;
                  }

                  /* ── TOTALS ── */
                  .receipt-root .totals-wrap {
                    margin-top: 6px;
                    display: flex;
                    justify-content: flex-end;
                  }

                  .receipt-root .totals-block {
                    width: 320px;
                    border-top: 1px solid var(--rule);
                    padding-top: 14px;
                  }

                  .receipt-root .totals-row {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    font-size: 13px;
                    color: var(--ink-soft);
                    font-weight: 300;
                    padding: 4px 0;
                  }

                  .receipt-root .totals-row.discount-highlight {
                    margin: 8px 0 4px;
                    padding: 9px 11px;
                    background: var(--discount-bg);
                    border: 1px dashed var(--green-ink);
                    border-radius: 6px;
                    color: var(--green-ink);
                    font-weight: 400;
                    font-size: 12px;
                    gap: 8px;
                  }

                  .receipt-root .totals-row.discount-highlight .discount-label-wrap {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    min-width: 0;
                    line-height: 1.3;
                  }

                  .receipt-root .totals-row.discount-highlight .discount-icon {
                    width: 13px;
                    height: 13px;
                    flex-shrink: 0;
                    color: var(--green-ink);
                  }

                  .receipt-root .totals-row.discount-highlight .discount-amount {
                    font-size: 12.5px;
                    font-weight: 600;
                    color: var(--green-ink);
                    white-space: nowrap;
                    font-variant-numeric: tabular-nums;
                  }

                  .receipt-root .subtotal-amount {
                    color: var(--ink);
                    font-weight: 400;
                    font-variant-numeric: tabular-nums;
                  }

                  .receipt-root .totals-row.grand {
                    border-top: 2px solid var(--ink);
                    margin-top: 10px;
                    padding-top: 14px;
                    font-size: 14px;
                    font-weight: 500;
                    color: var(--ink);
                  }

                  .receipt-root .totals-row.grand .amount {
                    font-family: 'Poppins', sans-serif;
                    font-size: 28px;
                    font-weight: 400;
                    line-height: 1;
                    color: var(--ink);
                  }

                  .receipt-root .totals-row.amount-paid { align-items: center; gap: 16px; 
                    margin-top: 8px;
                    padding: 10px 14px;
                    background: var(--green-bg);
                    border-left: 3px solid var(--green);
                    font-weight: 500;
                    color: var(--green);
                  }

                  .receipt-root .totals-row.amount-paid .amount {
                    font-family: 'Poppins', sans-serif;
                    font-size: 20px;
                    font-weight: 400;
                    line-height: 1;
                    color: var(--green);
                  }

                  .receipt-root .totals-row.balance {
                    padding: 6px 0;
                    font-weight: 400;
                    color: var(--ink-mid);
                    border-top: 1px dashed var(--rule);
                    margin-top: 6px;
                  }

                  /* ── PAYMENT METHOD ── */
                  .receipt-root .payment-method {
                    margin-top: 44px;
                    padding: 24px 28px;
                    background: var(--warm-white);
                    border-top: 2px solid var(--ink);
                  }

                  .receipt-root .payment-method-title {
                    font-size: 10px;
                    font-weight: 600;
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    color: var(--ink);
                    margin-bottom: 14px;
                  }

                  .receipt-root .payment-method-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 4px 40px;
                    font-size: 13px;
                    color: var(--ink-soft);
                    font-weight: 300;
                  }

                  .receipt-root .payment-method-grid strong {
                    font-weight: 500;
                    color: var(--ink-mid);
                  }

                  /* ── THANK YOU ── */
                  .receipt-root .thankyou {
                    margin-top: 44px;
                    text-align: center;
                    padding: 32px 24px;
                    border: 1px solid var(--rule);
                    background: #fff;
                  }

                  .receipt-root .thankyou-heading {
                    font-family: 'Poppins', sans-serif;
                    font-size: 28px;
                    font-weight: 300;
                    font-style: italic;
                    color: var(--gold);
                    margin-bottom: 6px;
                  }

                  .receipt-root .thankyou-body {
                    font-size: 13px;
                    color: var(--ink-soft);
                    font-weight: 300;
                    line-height: 1.7;
                  }

                  /* ── SIGNATURE ── */
                  .receipt-root .signature {
                    margin-top: 44px;
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 40px;
                  }

                  .receipt-root .sig-block { padding-top: 14px; border-top: 1px solid var(--rule); }

                  .receipt-root .sig-label {
                    font-size: 9px;
                    font-weight: 600;
                    letter-spacing: 2.5px;
                    text-transform: uppercase;
                    color: var(--ink-soft);
                    margin-bottom: 30px;
                  }

                  .receipt-root .sig-line {
                    border-bottom: 1px solid var(--ink-soft);
                    margin-bottom: 6px;
                  }

                  .receipt-root .sig-name {
                    font-size: 12px;
                    color: var(--ink-soft);
                    font-weight: 300;
                  }

                  /* ── FOOTER ── */
                  .receipt-root .footer {
                    margin-top: 48px;
                    padding-top: 22px;
                    border-top: 1px solid var(--rule);
                    text-align: center;
                  }

                  .receipt-root .footer-name {
                    font-family: 'Poppins', sans-serif;
                    font-size: 15px;
                    font-weight: 400;
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    color: var(--ink);
                    margin-bottom: 5px;
                  }

                  .receipt-root .footer-contact {
                    font-size: 12px;
                    font-weight: 300;
                    color: var(--ink-soft);
                    letter-spacing: 0.5px;
                    line-height: 1.9;
                  }

                  @media print {
                    .receipt-root { background: white; }
                    .receipt-root .page { padding: 32px; }
                  }
                  
                  @media (max-width: 640px) {
                    .receipt-root:not(.pdf-export) .page { padding: 32px 20px 48px; }
                    .receipt-root:not(.pdf-export) .header h1 { font-size: 32px; }
                    .receipt-root:not(.pdf-export) .meta { grid-template-columns: 1fr; gap: 12px; padding: 20px; }
                    .receipt-root:not(.pdf-export) .amount-box { padding: 24px 20px; margin-bottom: 32px; }
                    .receipt-root:not(.pdf-export) .items-header { display: none; }
                    .receipt-root:not(.pdf-export) .item-row { grid-template-columns: 1fr; gap: 8px; position: relative; padding: 16px 0; }
                    .receipt-root:not(.pdf-export) .item-row .item-qty::before { content: "Qty: "; color: var(--ink-soft); }
                    .receipt-root:not(.pdf-export) .item-row .item-total { text-align: left; }
                    .receipt-root:not(.pdf-export) .item-row .item-total::before { content: "Total: "; color: var(--ink-soft); font-family: 'Poppins', sans-serif; font-size: 13px; }
                    .receipt-root:not(.pdf-export) .totals { width: 100%; margin-left: 0; margin-top: 32px; }
                    .receipt-root:not(.pdf-export) .payment-method { padding: 20px; }
                    .receipt-root:not(.pdf-export) .payment-method > div { grid-template-columns: 1fr; gap: 12px; }
                    .receipt-root:not(.pdf-export) .signature { grid-template-columns: 1fr; gap: 24px; }
                  }
                ` }} />
                
                {(() => {
                  const invoice = invoices.find(i => i.id === previewPayment.invoiceId);
                  const project = projects.find(p => p.id === invoice?.projectId);
                  const client = clients.find(c => c.id === invoice?.clientId);
                  
                  const invoicePayments = payments
                    .filter(p => p.invoiceId === previewPayment.invoiceId)
                    .sort((a, b) => {
                      const dateA = new Date(a.date).getTime();
                      const dateB = new Date(b.date).getTime();
                      if (dateA !== dateB) return dateA - dateB;
                      return a.id.localeCompare(b.id);
                    });
                  const paymentIndex = invoicePayments.findIndex(p => p.id === previewPayment.id);
                  const previousAmountPaid = invoicePayments
                    .slice(0, paymentIndex >= 0 ? paymentIndex : 0)
                    .reduce((sum, p) => sum + p.amount, 0);
                    
                  const balance = invoice ? invoice.totalAmount - (previousAmountPaid + previewPayment.amount) : 0;
                  
                  const linkedQuote = invoice?.quoteId ? quotes.find(q => q.id === invoice.quoteId) : undefined;
                  const renderDescription = (description: string) => {
                    if (!description) return <div className="item-name">Item description</div>;
                    const { title, inclusions } = parseLineItemDescription(description, linkedQuote);
                    if (inclusions.length > 0) {
                      return (
                        <>
                          <div className="item-name">{title}</div>
                          <ul className="item-desc" style={{ listStyleType: 'square', paddingLeft: '1.25rem', marginTop: '0.25rem', marginBottom: '0' }}>
                            {inclusions.map((inc, i) => (
                              <li key={i} style={{ paddingLeft: '0.25rem', marginBottom: '0.25rem' }}>{inc}</li>
                            ))}
                          </ul>
                        </>
                      );
                    }
                    return <div className="item-name">{title}</div>;
                  };

                  return (
                    <div ref={receiptRef} className={`receipt-root theme-${getResolvedTheme(settings.documentTheme, settings.companyEmail)} w-full mx-auto max-w-[760px] pb-10`}>
                      <div className="page">
                        
                        {/* HEADER */}
                        <header className="header">
                          <div className="header-left">
                            <div className="studio-name">{getPhotographyName(settings)}</div>
                            {settings?.companyAddress && (
                              <div className="studio-tagline">{settings.companyAddress}</div>
                            )}
                          </div>
                          <div className="header-right">
                            <div className="receipt-label">Re<em>ceipt</em></div>
                            <div className="paid-stamp">Payment Received</div>
                          </div>
                        </header>

                        {/* META */}
                        <div className="meta-wrap">
                          <div className="meta-block accent">
                            <div className="meta-block-title">Received From</div>
                            <div className="meta-line"><strong>{client?.name || 'Client'}</strong></div>
                            {(client?.phone || client?.email) && <div className="meta-line">{formatPhoneNumber(client?.phone || '') || client?.email}</div>}
                          </div>

                          <div className="meta-block">
                            <div className="meta-block-title">Receipt Details</div>
                            <div className="meta-line"><strong>Receipt No.</strong> &nbsp;{formatReceiptNumber(previewPayment)}</div>
                            <div className="meta-line"><strong>Date Paid</strong> &nbsp;&nbsp;&nbsp;{format(new Date(previewPayment.date), 'dd · MM · yyyy')}</div>
                            {project?.title && <div className="meta-line"><strong>Project</strong> &nbsp;&nbsp;&nbsp;&nbsp;{project.title}</div>}
                            <div className="meta-line"><strong>Ref. Invoice</strong> &nbsp;{invoice ? formatInvoiceNumber(invoice, quotes.find(q => q.id === invoice.quoteId), quotes) : '——————'}</div>
                          </div>
                        </div>

                        {/* LINE ITEMS */}
                        <div className="section-label">Payment For</div>

                        <table className="items-table">
                          <thead>
                            <tr>
                              <th style={{width: '60%'}}>Description</th>
                              <th style={{width: '20%', textAlign: 'right', whiteSpace: 'nowrap'}}>Package Total</th>
                              <th style={{width: '20%', textAlign: 'right', whiteSpace: 'nowrap'}}>Amount Paid</th>
                            </tr>
                          </thead>
                          <tbody>
                            {invoice?.lineItems.map((item: any, idx: number) => {
                              const itemPrice = item.price || 0;
                              const hasAllocations = previewPayment.allocations && Object.keys(previewPayment.allocations).length > 0;
                              let amountForThisItem = previewPayment.allocations?.[idx] || 0;
                              
                              if (!hasAllocations) {
                                // Fallback: Distribute amount paid over line items sequentially for display
                                let accumulatedOriginalAmount = 0;
                                if (idx > 0) {
                                  for (let i = 0; i < idx; i++) accumulatedOriginalAmount += invoice.lineItems[i].price || 0;
                                }
                                amountForThisItem = 0;
                                
                                const itemStart = accumulatedOriginalAmount;
                                const itemEnd = itemStart + itemPrice;
                                
                                const paymentStart = previousAmountPaid;
                                const paymentEnd = previousAmountPaid + previewPayment.amount;

                                const overlapStart = Math.max(itemStart, paymentStart);
                                const overlapEnd = Math.min(itemEnd, paymentEnd);

                                if (overlapEnd > overlapStart) {
                                  amountForThisItem = overlapEnd - overlapStart;
                                }
                              }

                              return (
                                <tr key={idx}>
                                  <td>
                                    {renderDescription(item.description)}
                                  </td>
                                  <td style={{textAlign: 'right', whiteSpace: 'nowrap'}}>KES {itemPrice.toLocaleString()}</td>
                                  <td style={{textAlign: 'right', whiteSpace: 'nowrap'}}>{amountForThisItem > 0 ? `KES ${amountForThisItem.toLocaleString()}` : 'KES —'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {/* TOTALS */}
                        <div className="totals-wrap">
                          <div className="totals-block">
                            {(() => {
                              const hasDiscount = !!(invoice?.discountAmount && invoice.discountAmount > 0);
                              const displaySubtotal = hasDiscount
                                ? (invoice!.subtotal ?? invoice!.totalAmount + (invoice!.discountAmount || 0))
                                : (invoice?.totalAmount ?? 0);
                              const savingsPct = hasDiscount && displaySubtotal > 0
                                ? (invoice!.discountType === 'percentage' && invoice!.discountValue
                                  ? (Number.isInteger(invoice!.discountValue)
                                    ? invoice!.discountValue
                                    : Number(invoice!.discountValue.toFixed(1)))
                                  : Math.round(((invoice!.discountAmount || 0) / displaySubtotal) * 100))
                                : 0;
                              return (
                                <>
                                  <div className="totals-row">
                                    <span>Package Total</span>
                                    <span className={hasDiscount ? 'subtotal-amount' : undefined}>
                                      KES {displaySubtotal.toLocaleString()}
                                    </span>
                                  </div>

                                  {hasDiscount && (
                                    <div className="totals-row discount-highlight">
                                      <span className="discount-label-wrap">
                                        <svg
                                          className="discount-icon"
                                          viewBox="0 0 24 24"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="1.8"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          aria-hidden="true"
                                        >
                                          <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                                          <path d="M20 3v4" />
                                          <path d="M22 5h-4" />
                                        </svg>
                                        <span>
                                          {invoice!.discountLabel || 'Discount applied'}
                                          {savingsPct > 0 ? ` · ${savingsPct}% off` : ''}
                                        </span>
                                      </span>
                                      <span className="discount-amount">
                                        – KES {(invoice!.discountAmount || 0).toLocaleString()}
                                      </span>
                                    </div>
                                  )}
                                </>
                              );
                            })()}

                            {previousAmountPaid > 0 && (
                              <div className="totals-row">
                                <span>Previous Amount Paid</span>
                                <span>KES {previousAmountPaid.toLocaleString()}</span>
                              </div>
                            )}

                            <div className="totals-row grand">
                              <span>Total Due</span>
                              <span className="amount">KES {((invoice?.totalAmount || 0) - previousAmountPaid).toLocaleString()}</span>
                            </div>

                            <div className="totals-row amount-paid">
                              <span style={{whiteSpace: 'nowrap'}}>Amount Received</span>
                              <span className="amount">KES {previewPayment.amount.toLocaleString()}</span>
                            </div>

                            <div className="totals-row balance">
                              <span>Balance Remaining</span>
                              <span>KES {balance.toLocaleString()}</span>
                            </div>
                          </div>
                        </div>

                        {/* PAYMENT METHOD */}
                        <div className="payment-method">
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 40px', marginBottom: '14px' }}>
                            <div className="payment-method-title" style={{ marginBottom: 0 }}>Payment Method</div>
                            {settings?.paymentDetails && <div className="payment-method-title" style={{ marginBottom: 0 }}>Payment Details</div>}
                          </div>
                          <div className="payment-method-grid">
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <div><strong>Method</strong> &nbsp; {previewPayment.method.toUpperCase()}</div>
                              <div><strong>Transaction Ref.</strong> &nbsp; {previewPayment.reference || '——————'}</div>
                              <div><strong>Received By</strong> &nbsp; {settings?.ownerName ? formatCapitalizedName(settings.ownerName) : getPhotographyName(settings)}</div>
                            </div>
                            
                            {settings?.paymentDetails && (
                              <div style={{ display: 'flex', flexDirection: 'column' }}>
                                <div style={{ lineHeight: 1.6 }}>
                                  {sanitizePaymentDetails(settings.paymentDetails, settings).split('\n').filter(line => line.trim()).map((line, i) => (
                                    <div key={i}>{line}</div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* THANK YOU */}
                        <div className="thankyou">
                          <div className="thankyou-heading">Thank you, {client?.name?.trim() ? client.name.trim().split(/\s+/)[0] : 'Client'}.</div>
                          <div className="thankyou-body">
                            {balance > 0 ? (
                              <>
                                Your payment is confirmed. We look forward to capturing beautiful memories.<br/>
                                <span>The remaining balance of <strong>KES {balance.toLocaleString()}</strong> is due on the shoot day before the session begins.</span>
                              </>
                            ) : (
                              <>
                                Your payment is confirmed. Your balance is fully cleared. We appreciate you choosing us to capture your beautiful moments!
                              </>
                            )}
                          </div>
                        </div>

                        {/* SIGNATURE */}
                        <div className="signature">
                          <div className="sig-block">
                            <div className="sig-label">Issued By — {getPhotographyName(settings)}</div>
                            <div className="sig-line"></div>
                            <div className="sig-name">{settings?.ownerName ? formatCapitalizedName(settings.ownerName) : getPhotographyName(settings)}</div>
                          </div>
                          <div className="sig-block">
                            <div className="sig-label">Client Acknowledgement</div>
                            <div className="sig-line"></div>
                            <div className="sig-name">{client?.name || 'Client'}</div>
                          </div>
                        </div>

                        {/* STAMPS */}
                        {(() => {
                          const totalPaidSoFar = previousAmountPaid + previewPayment.amount;
                          const isPaidInFull = balance <= 0;
                          const isPartiallyPaid = !isPaidInFull && (totalPaidSoFar > 0 || (invoice?.amountPaid || 0) > 0);

                          if (!isPaidInFull && !isPartiallyPaid) return null;

                          const stampLabel = isPaidInFull ? 'PAID IN FULL' : 'PARTIALLY PAID';
                          const stampColor = isPaidInFull ? '#16a34a' : '#f97316';
                          const parsedDate = previewPayment.date ? new Date(previewPayment.date) : null;
                          const stampDate = parsedDate && !isNaN(parsedDate.getTime())
                            ? format(parsedDate, 'dd MMM yyyy').toUpperCase()
                            : '';

                          return (
                            <div style={{
                              position: 'absolute',
                              bottom: '150px',
                              right: '60px',
                              transform: 'rotate(-12deg)',
                              border: `8px solid ${stampColor}`,
                              color: stampColor,
                              padding: '5px',
                              borderRadius: '12px',
                              opacity: 0.2,
                              mixBlendMode: 'multiply',
                              pointerEvents: 'none',
                              userSelect: 'none',
                              zIndex: 10,
                            }}>
                              <div style={{
                                border: `1px solid ${stampColor}`,
                                borderRadius: '7px',
                                padding: '14px 30px 12px',
                                textAlign: 'center',
                              }}>
                                <div style={{
                                  fontFamily: "'Cormorant Garamond', Georgia, serif",
                                  fontSize: '48px',
                                  fontWeight: 600,
                                  textTransform: 'uppercase',
                                  letterSpacing: '0.15em',
                                  lineHeight: 1.05,
                                }}>
                                  {stampLabel}
                                </div>
                                {stampDate && (
                                  <div style={{
                                    borderTop: `1px solid ${stampColor}`,
                                    marginTop: '10px',
                                    paddingTop: '8px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '12px',
                                  }}>
                                    <span style={{
                                      width: '22px',
                                      height: '1px',
                                      backgroundColor: stampColor,
                                      opacity: 0.7,
                                    }} />
                                    <span style={{
                                      fontFamily: "'Jost', 'Poppins', sans-serif",
                                      fontSize: '15px',
                                      fontWeight: 600,
                                      textTransform: 'uppercase',
                                      letterSpacing: '0.24em',
                                      lineHeight: 1.2,
                                      fontVariantNumeric: 'tabular-nums',
                                      whiteSpace: 'nowrap',
                                    }}>
                                      {stampDate}
                                    </span>
                                    <span style={{
                                      width: '22px',
                                      height: '1px',
                                      backgroundColor: stampColor,
                                      opacity: 0.7,
                                    }} />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* FOOTER */}
                        <footer className="footer">
                          <div className="footer-name">{getPhotographyName(settings)}</div>
                          <div className="footer-contact">
                            {settings?.companyEmail && <span>{settings.companyEmail}</span>}
                            {settings?.companyEmail && settings?.companyAddress && <span> · </span>}
                            {settings?.companyAddress && <span>{settings.companyAddress}</span>}
                            {(settings?.companyEmail || settings?.companyAddress) && (settings?.companyWebsite || settings?.companyPhone) && <br/>}
                            {settings?.companyWebsite && <span>{settings.companyWebsite}</span>}
                            {settings?.companyWebsite && settings?.companyPhone && <span> · </span>}
                            {settings?.companyPhone && <span>{settings.companyPhone}</span>}
                          </div>
                        </footer>

                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
            <div className="flex justify-end mt-4">
              <Button onClick={handleDownloadPDF} disabled={isGeneratingPDF} className="bg-primary text-primary-foreground hover:bg-primary/90">
                {isGeneratingPDF ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Generating...</>
                ) : (
                  <><Download className="w-4 h-4 mr-2" /> Download PDF</>
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Mobile Card View (Phone / Small Tablet) */}
      <div className="block md:hidden space-y-3">
        {sortedPayments.length === 0 ? (
          <div className="bg-white dark:bg-card rounded-xl border p-8 text-center text-muted-foreground shadow-sm">
            {searchQuery.trim()
              ? `No payments matching "${searchQuery.trim()}".`
              : "No payments recorded yet."}
          </div>
        ) : (
          sortedPayments.map((payment) => {
            const invoice = invoices.find((i) => i.id === payment.invoiceId);
            const project = projects.find((p) => p.id === invoice?.projectId);
            const client = clients.find((c) => c.id === invoice?.clientId);

            return (
              <div
                key={payment.id}
                className="bg-white dark:bg-card rounded-xl border border-slate-200/80 dark:border-border p-4 shadow-sm hover:shadow-md transition-shadow space-y-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-border/60 pb-2.5">
                  <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {formatReceiptNumber(payment)}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {format(new Date(payment.date), "MMM d, yyyy")}
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-muted text-slate-700 dark:text-slate-300 font-medium capitalize">
                      {payment.method}
                    </span>
                  </div>
                </div>

                <div>
                  <h4 className="font-semibold text-base text-slate-900 dark:text-slate-100 leading-tight">
                    {project?.title || "Unknown Project"}
                  </h4>
                  <p className="text-sm text-muted-foreground mt-0.5">
                    {client?.name || "Unknown Client"}
                  </p>
                </div>

                <div className="flex items-baseline justify-between pt-1 bg-slate-50 dark:bg-muted/40 px-3 py-2 rounded-lg">
                  <div>
                    <span className="text-xs text-muted-foreground block">Amount Received</span>
                    <span className="text-base font-bold text-green-600 dark:text-green-400">
                      KES {payment.amount.toLocaleString()}
                    </span>
                  </div>
                  {payment.reference && (
                    <div className="text-right">
                      <span className="text-xs text-muted-foreground block">Ref</span>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
                        {payment.reference}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-border/60">
                  <div className="flex items-center gap-2 flex-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenDialog(payment)}
                      className="h-10 text-xs flex-1 font-medium text-slate-700 dark:text-slate-200"
                    >
                      <Edit className="w-3.5 h-3.5 mr-1.5" />
                      Edit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => generateReceipt(payment, "preview")}
                      className="h-10 text-xs flex-1 font-medium text-slate-700 dark:text-slate-200"
                    >
                      <Eye className="w-3.5 h-3.5 mr-1.5" />
                      Receipt
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => generateReceipt(payment, "download")}
                    className="h-10 w-10 shrink-0 text-slate-600 hover:text-primary"
                    title="Download Receipt PDF"
                  >
                    <Download className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setPaymentToDelete(payment.id)}
                    className="h-10 w-10 shrink-0 text-destructive hover:bg-destructive/10"
                    title="Delete Payment"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop / Tablet Table View */}
      <Card className="hidden md:block">
        <CardContent className="p-0">
          <Table className="min-w-[800px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="whitespace-nowrap">Receipt No</TableHead>
                <TableHead className="cursor-pointer hover:bg-muted/50 transition-colors whitespace-nowrap" onClick={() => handleSort('date')}>
                  <div className="flex items-center gap-1">
                    Date
                    {sortField === 'date' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-muted-foreground/60" />
                    )}
                  </div>
                </TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Project</TableHead>
                <TableHead className="cursor-pointer hover:bg-muted/50 transition-colors whitespace-nowrap" onClick={() => handleSort('method')}>
                  <div className="flex items-center gap-1">
                    Method
                    {sortField === 'method' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-muted-foreground/60" />
                    )}
                  </div>
                </TableHead>
                <TableHead className="whitespace-nowrap">Reference</TableHead>
                <TableHead className="cursor-pointer hover:bg-muted/50 transition-colors whitespace-nowrap" onClick={() => handleSort('amount')}>
                  <div className="flex items-center gap-1">
                    Amount
                    {sortField === 'amount' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-muted-foreground/60" />
                    )}
                  </div>
                </TableHead>
                <TableHead className="text-right sticky right-0 bg-white/95 dark:bg-card/95 backdrop-blur z-20 shadow-[-4px_0_8px_-2px_rgba(0,0,0,0.06)] pr-4 min-w-[150px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedPayments.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    {searchQuery.trim()
                      ? `No payments matching "${searchQuery.trim()}".`
                      : "No payments recorded yet."}
                  </TableCell>
                </TableRow>
              ) : (
                sortedPayments.map((payment) => {
                  const invoice = invoices.find(i => i.id === payment.invoiceId);
                  const project = projects.find(p => p.id === invoice?.projectId);
                  const client = clients.find(c => c.id === invoice?.clientId);
                  
                  return (
                    <TableRow key={payment.id} className="group hover:bg-muted/50 transition-colors">
                      <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {formatReceiptNumber(payment)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{format(new Date(payment.date), 'MMM d, yyyy')}</TableCell>
                      <TableCell className="font-medium max-w-[160px] truncate" title={client?.name || 'Unknown Client'}>
                        {client?.name || 'Unknown Client'}
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate" title={project?.title || 'Unknown Project'}>
                        {project?.title || 'Unknown Project'}
                      </TableCell>
                      <TableCell className="capitalize whitespace-nowrap">{payment.method}</TableCell>
                      <TableCell className="font-mono text-xs whitespace-nowrap">{payment.reference || '-'}</TableCell>
                      <TableCell className="font-semibold text-green-600 dark:text-green-400 whitespace-nowrap">
                        KES {payment.amount.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right sticky right-0 bg-white dark:bg-card group-hover:bg-slate-50 dark:group-hover:bg-muted/50 transition-colors z-10 shadow-[-4px_0_8px_-2px_rgba(0,0,0,0.06)] pr-4">
                        <div className="flex items-center justify-end gap-1">
                          <ActionTooltip content="Edit Payment Record">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleOpenDialog(payment)}
                              className="text-foreground hover:text-primary hover:bg-muted"
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                          </ActionTooltip>
                          <ActionTooltip content="Preview Payment Receipt">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => generateReceipt(payment, 'preview')}
                              className="text-foreground hover:text-primary hover:bg-muted"
                            >
                              <Eye className="w-4 h-4" />
                            </Button>
                          </ActionTooltip>
                          <ActionTooltip content="Download Receipt PDF">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => generateReceipt(payment, 'download')}
                              className="text-foreground hover:text-primary hover:bg-muted"
                            >
                              <Download className="w-4 h-4" />
                            </Button>
                          </ActionTooltip>
                          <ActionTooltip content="Delete Payment Record">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setPaymentToDelete(payment.id)}
                            >
                              <Trash2 className="w-4 h-4 text-destructive" />
                            </Button>
                          </ActionTooltip>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ConfirmDeleteDialog
        isOpen={!!paymentToDelete}
        onOpenChange={(open) => !open && setPaymentToDelete(null)}
        onConfirm={() => {
          if (paymentToDelete) {
            deletePayment(paymentToDelete);
            setPaymentToDelete(null);
          }
        }}
        title="Delete Payment"
        description="Are you sure you want to delete this payment? This action cannot be undone."
      />
    </div>
  );
}
