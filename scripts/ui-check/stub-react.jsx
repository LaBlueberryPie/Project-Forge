// Browser stand-in for @forge/react, used only by scripts/ui-check. Each UI Kit
// component becomes a plain element so the real entry module can render in Chromium.
import React from 'react';
import { createRoot } from 'react-dom/client';

const tag = (name, el = 'div') => {
  const Component = ({ children, title, label, appearance, onClick, isDisabled, href }) => React.createElement(
    el,
    { 'data-ui': name, 'data-appearance': appearance, onClick, disabled: isDisabled, href },
    title ? React.createElement('strong', { 'data-title': true }, title) : null,
    label && !children ? label : null,
    children,
  );
  Component.displayName = name;
  return Component;
};

export const Box = tag('Box');
export const Button = tag('Button', 'button');
export const Code = tag('Code', 'code');
export const Heading = tag('Heading', 'h3');
export const Inline = tag('Inline');
export const Link = tag('Link', 'a');
export const List = tag('List', 'ul');
export const ListItem = tag('ListItem', 'li');
export const Lozenge = tag('Lozenge', 'span');
export const SectionMessage = tag('SectionMessage', 'section');
export const Spinner = tag('Spinner', 'span');
export const Stack = tag('Stack');
export const Strong = tag('Strong', 'strong');
export const Text = tag('Text', 'p');
export const xcss = (style) => style;
export const useProductContext = () => ({ siteUrl: 'https://example.atlassian.net' });

const ForgeReconciler = {
  render(element) {
    window.__rrRendered = (window.__rrRendered || 0) + 1;
    createRoot(document.getElementById('root')).render(element);
  },
};
export default ForgeReconciler;
