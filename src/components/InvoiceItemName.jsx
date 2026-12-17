import ProductThumb from './ProductThumb';

// No wrapper when there is no image, so existing invoices keep the same DOM.
export default function InvoiceItemName({ image, children }) {
  if (!image) return children;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
      <ProductThumb image={image} size={45} placeholder={false} className="inv-item-thumb" />
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>{children}</div>
    </div>
  );
}
