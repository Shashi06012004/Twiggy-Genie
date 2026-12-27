import { IconAlert, IconBag, IconClose, IconRefresh } from './Icons.jsx'

export function CartPanel({ cart, user, token, open, mobileOpen, onCloseMobile, onRefresh }) {
  return (
    <>
      {mobileOpen && <div className="drawer-backdrop cart-backdrop" onClick={onCloseMobile} aria-hidden="true" />}
      <aside
        className={`cart-panel ${open ? 'open' : 'collapsed'} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Order ticket"
      >
        <div className="panel-header">
          <span className="panel-title">
            <IconBag />
            <span>Order ticket</span>
            {cart?.item_count > 0 && <span className="count-badge num">{cart.item_count}</span>}
          </span>
          <div className="panel-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={onRefresh}
              disabled={!token}
              aria-label="Refresh cart"
              title="Refresh cart"
            >
              <IconRefresh />
            </button>
            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={onCloseMobile}
              aria-label="Close order ticket"
            >
              <IconClose />
            </button>
          </div>
        </div>

        {!cart || !cart.items || cart.items.length === 0 ? (
          <div className="empty-cart">
            <div className="empty-cart-icon">
              <IconBag />
            </div>
            <div className="empty-title">No items yet</div>
            <p className="muted small">
              Ask Genie to search restaurants or add dishes in {user?.city || 'your city'}.
            </p>
          </div>
        ) : (
          <div className="cart">
            <div className="cart-summary-card">
              <div className="cart-summary-row">
                <span className="muted small">Items</span>
                <span className="num strong">{cart.item_count}</span>
              </div>
              <div className="cart-summary-row">
                <span className="muted small">Total</span>
                <span className="cart-total num">₹{cart.total}</span>
              </div>
            </div>

            <div className="cart-items">
              {cart.items.map((it) => (
                <div key={it.cart_item_id} className={`cart-item ${!it.compatible ? 'bad' : ''}`}>
                  <div className="cart-item-top">
                    <div className="cart-item-title">
                      <span
                        className={`diet-dot ${it.veg_type === 'veg' ? 'veg' : 'nonveg'}`}
                        title={it.veg_type}
                      />
                      <span className="cart-item-name">{it.name}</span>
                    </div>
                    <span className="cart-item-price num">₹{it.line_total}</span>
                  </div>
                  <div className="cart-item-sub">
                    {it.restaurant_name} · <span className="num">₹{it.unit_price} × {it.qty}</span>
                  </div>
                  <div className="cart-item-meta muted">
                    <span className="num">{it.eta_minutes} min</span>
                    <span>·</span>
                    <span>spice {it.spice_level}</span>
                    <span>·</span>
                    <span>{it.veg_type}{it.jain_friendly ? ' · jain' : ''}</span>
                  </div>
                  {it.issues?.length > 0 && (
                    <div className="warn">
                      <IconAlert />
                      <span>{it.issues.join('; ')}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {cart.warnings?.length > 0 && (
              <div className="cart-warnings">
                {cart.warnings.map((w, i) => (
                  <div key={i} className="warn">
                    <IconAlert />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="cart-footer muted small">
          Orders require a preview and your explicit confirmation before placement.
        </div>
      </aside>
    </>
  )
}
