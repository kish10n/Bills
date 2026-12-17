import ProductThumb from './ProductThumb';

// An invoice table's item name cell: a product picture before the name when
// the line has one; otherwise the existing content with no extra wrapper.
export default function InvoiceItemName({ image, children }) {
  if (!image) return children;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
      <ProductThumb image={image} size={45} placeholder={false} className="inv-item-thumb" />
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>{children}</div>
    </div>
  );
}
