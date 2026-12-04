export const ERP_QUOTES = "/erp/orcamentos";
export const ERP_QUOTE_NEW = "/erp/orcamentos/novo";
export const ERP_CALCULATOR = "/erp/calculadora";

export function erpQuotePath(id: string): string {
  return `/erp/orcamentos/${encodeURIComponent(id)}`;
}
