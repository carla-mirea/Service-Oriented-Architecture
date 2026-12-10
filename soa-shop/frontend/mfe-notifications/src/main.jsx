import React from "react";
import { createRoot } from "react-dom/client";
import NotificationsApp from "./NotificationsApp.jsx";

// Wraps the React app in a Web Component: <notifications-mfe token="..."></notifications-mfe>
class NotificationsMfe extends HTMLElement {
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
    this.root.render(<NotificationsApp token={this.getAttribute("token")} />);
  }
}

if (!customElements.get("notifications-mfe")) {
  customElements.define("notifications-mfe", NotificationsMfe);
}
