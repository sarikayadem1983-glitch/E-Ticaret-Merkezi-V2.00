import { code128Bars } from '@/lib/code128';
import { channelName } from '@/lib/orders';
import { placeLine, type ShippingLabelData, upperTr } from '@/lib/shipping-label';

const FONT = 'Arial, Helvetica, sans-serif';
const box = { border: '0.3mm solid #000', padding: '1mm 1.5mm' } as const;
const tag = { fontSize: '2.6mm', fontWeight: 700 } as const;

function Barcode({ value }: { value: string }) {
  const { bars, width } = code128Bars(value);
  return (
    <svg
      viewBox={`-10 0 ${width + 20} 40`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: '15mm', display: 'block' }}
      role="img"
      aria-label={`Barkod ${value}`}
    >
      {bars.map(([x, w]) => (
        <rect key={x} x={x} y={0} width={w} height={40} fill="#000" />
      ))}
    </svg>
  );
}

/**
 * SHP-04 label template: 100 x 150 mm. Pure presentation of the backend data;
 * every value is escaped by React, nothing is shortened.
 */
export function ShippingLabel({ data }: { data: ShippingLabelData }) {
  const place = placeLine(data.address);
  return (
    <div
      className="shipping-label"
      style={{
        width: '100mm',
        height: '150mm',
        boxSizing: 'border-box',
        padding: '3mm',
        background: '#fff',
        color: '#000',
        fontFamily: FONT,
        overflow: 'hidden',
        pageBreakAfter: 'always',
        breakAfter: 'page',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '2mm' }}>
        <div
          style={{
            ...box,
            borderWidth: '0.6mm',
            fontSize: '4.2mm',
            fontWeight: 800,
            fontStyle: 'italic',
            lineHeight: 1.1,
            flex: '0 0 auto',
          }}
        >
          {upperTr(channelName(data.channel))}
          <br />
          GÖNDERİSİ
        </div>
        <div style={{ width: '0.4mm', alignSelf: 'stretch', background: '#000' }} />
        <div style={{ flex: 1, textAlign: 'center', fontSize: '3.6mm', fontWeight: 700 }}>
          {data.cargoProvider ?? ''}
        </div>
      </div>

      <div style={{ border: '0.5mm solid #000', borderRadius: '2mm', marginTop: '2mm', padding: '1.5mm' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: '4.4mm', fontWeight: 800 }}>Kargo Barkodu</span>
          <span style={{ fontSize: '2.8mm' }}>
            Sipariş: <b>{data.externalOrderNo ?? '-'}</b>
          </span>
        </div>
        <div style={{ margin: '1mm 0' }}>
          <Barcode value={data.trackingNo} />
        </div>
        <div
          style={{
            textAlign: 'center',
            fontFamily: 'monospace',
            fontWeight: 800,
            fontSize: '4.6mm',
            letterSpacing: '0.6mm',
            borderBottom: '0.3mm solid #000',
            paddingBottom: '1mm',
          }}
        >
          {data.trackingNo}
        </div>

        <div style={{ display: 'flex', gap: '1mm', marginTop: '1.5mm' }}>
          <div style={{ ...box, ...tag, width: '20mm', flex: '0 0 auto' }}>Müşteri Adı</div>
          <div style={{ ...box, flex: 1 }}>
            <div style={{ fontSize: '4mm', fontWeight: 800 }}>
              {data.customer.name ? upperTr(data.customer.name) : '-'}
            </div>
            {data.customer.phone && <div style={{ fontSize: '2.8mm' }}>Tel: {data.customer.phone}</div>}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '1mm', marginTop: '1mm' }}>
          <div style={{ ...box, ...tag, width: '20mm', flex: '0 0 auto' }}>Teslimat Adresi</div>
          <div style={{ ...box, flex: 1, fontSize: '2.9mm', lineHeight: 1.25, overflowWrap: 'anywhere' }}>
            {data.address.text}
            {place && (
              <>
                <br />
                <b>{place}</b>
              </>
            )}
          </div>
        </div>

        <div style={{ ...box, marginTop: '1mm', padding: 0 }}>
          <div style={{ ...tag, fontSize: '3.2mm', borderBottom: '0.3mm solid #000', padding: '1mm 1.5mm', background: '#eee' }}>
            Ürün Bilgileri
          </div>
          <div style={{ padding: '1mm 1.5mm' }}>
            {data.items.map((it, i) => (
              <div key={i} style={{ marginBottom: '1.5mm' }}>
                <div style={{ fontSize: '3mm', fontWeight: 700, lineHeight: 1.2 }}>{it.name}</div>
                <div style={{ display: 'inline-block', ...box, marginTop: '0.8mm', textAlign: 'center', minWidth: '8mm' }}>
                  <div style={{ fontSize: '2mm' }}>Adet</div>
                  <div style={{ fontSize: '4.2mm', fontWeight: 800 }}>{it.quantity}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ textAlign: 'center', fontSize: '2.6mm', marginTop: '1.5mm' }}>
        {data.companyName} · {data.items.reduce((n, i) => n + i.quantity, 0)}
      </div>
    </div>
  );
}
