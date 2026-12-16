import React from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { Image, Nav, Navbar } from "react-bootstrap";
import NavbarDefaultRoutes from "../../data/navbars/navbarRoutes";
import IdentityHeader from "../../sub-components/wallet/IdentityHeader";

const NavbarDefault: React.FC = () => {
  const router = useRouter();
  return (
    <header className="site-header border-bottom">
      <Navbar expand="lg" collapseOnSelect className="site-navbar">
        <Navbar.Brand as={Link} href="/" className="site-brand" aria-label="GNUS Dashboard">
          <Image alt="GNUS" width="157" height="34" src="images/logo/gnus-logo.png" />
          <span className="site-brand-tag">Dashboard</span>
        </Navbar.Brand>
        <Navbar.Toggle aria-controls="main-menu" className="site-menu-toggle">Menu</Navbar.Toggle>
        <Navbar.Collapse id="main-menu" className="site-navbar-menu">
          <Nav className="site-nav">
            {NavbarDefaultRoutes.map((item) => (
              <Nav.Link
                key={item.link}
                as={Link}
                href={item.link}
                active={router.pathname === item.link || router.pathname.startsWith(`${item.link}/`)}
              >
                {item.menuitem}
              </Nav.Link>
            ))}
          </Nav>
        </Navbar.Collapse>
        {/* Outside the collapse: from 768px up it is the always-visible sub-bar,
            on phones it only shows while the menu is open (.site-identity CSS). */}
        <div className="site-identity">
          <IdentityHeader />
        </div>
      </Navbar>
    </header>
  );
};

export default NavbarDefault;
