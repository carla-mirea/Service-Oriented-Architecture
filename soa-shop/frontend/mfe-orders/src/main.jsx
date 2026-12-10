import React from "react";
import { createRoot } from "react-dom/client";
import OrdersApp from "./OrdersApp.jsx";

// Wraps the React app in a Web Component: <orders-mfe token="..."></orders-mfe>.
// Any page can use it just by loading this script; it doesn't care how
// the host page is built.
class OrdersMfe extends HTMLElement {
  static observedAttributes = ["token"];

  connectedCallback() {
    this.root = createRoot(this);
    this.render();
  }

  attributeChangedCallback() {
    if (this.root) this.render();
  }

  disconnectedCallback() {
    this.root?.unmount();
    this.root = null;
  }

  render() {
    this.root.render(<OrdersApp token={this.getAttribute("token")} />);
  }
}

if (!customElements.get("orders-mfe")) {
  customElements.define("orders-mfe", OrdersMfe);
}
