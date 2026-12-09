import { useState } from 'react';
import { Link, NavLink } from 'react-router';
import { Icon } from '../../components/Icon.jsx';
import { paths } from '../paths.js';

export function AppHeader({ links = [], variant = 'passenger', account }) {
  const [open, setOpen] = useState(false);
  const hasMenu = links.length > 0;

  return (
    <header className={`app-header app-header--${variant}`}>
      <div className="app-header__inner">
        <Link to={variant === 'admin' ? paths.admin() : paths.home()} className="brand">
          <span className="brand__logo">
            <Icon name="bus" size={20} />
          </span>
          <span className="brand__name">Domnaer</span>
          {variant === 'admin' && <span className="brand__tag">Administration</span>}
        </Link>

        {!hasMenu && <div className="app-header__account">{account}</div>}

        {hasMenu && (
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={open}
            aria-controls="main-navigation"
            onClick={() => setOpen((value) => !value)}
          >
            <span className="menu-toggle__bar" aria-hidden="true" />
            <span className="visually-hidden">Menu</span>
          </button>
        )}

        {hasMenu && (
          <div id="main-navigation" className={open ? 'app-nav is-open' : 'app-nav'}>
            <nav aria-label="Main">
              <ul className="app-nav__links">
                {links.map((link) => (
                  <li key={link.to}>
                    <NavLink to={link.to} end={link.end} className="app-nav__link" onClick={() => setOpen(false)}>
                      {link.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="app-nav__tools">{account}</div>
          </div>
        )}
      </div>
    </header>
  );
}
