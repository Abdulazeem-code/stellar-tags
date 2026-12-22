# Stellar Tags Pay Button (WordPress Plugin)

A WordPress 6.x / PHP 8.1+ plugin that adds a **"Pay me with Stellar Tags"** Gutenberg block (`stellar-tags/pay-button`), shortcode (`[stellar_tags_pay]`), locally generated server-side SVG QR codes, and a WordPress Settings API admin screen.

## Features

- **Shortcode**: `[stellar_tags_pay tag="alice" amount="10" label="Tip me"]`
- **Gutenberg Block**: Dynamic `stellar-tags/pay-button` block with InspectorControls and live `ServerSideRender` preview, sharing the exact same PHP rendering and escaping logic as the shortcode.
- **Server-side QR Codes**: Generates crisp inline SVG QR codes locally in PHP using the bundled [BaconQrCode](https://github.com/Bacon/BaconQrCode) library (BSD-2-Clause). No external QR code APIs and no GD/Imagick extensions are required.
- **Admin Settings**: Configure the default Payment Dashboard URL (defaults to `https://stellar-tags.vercel.app`), default Stellar Tag, asset, button label, theme, and QR code behavior under **Settings -> Stellar Tags**.
- **Security**: Strict validation of dashboard URLs (HTTPS, plus `http://localhost` / `http://127.0.0.1` for local development), tags, 7-decimal Stellar amounts, assets (`XLM` or `CODE:G...`), and memos, with late WordPress escaping (`esc_url()`, `esc_html()`, `esc_attr()`, and SVG-specific `wp_kses()`).

## Requirements

- WordPress 6.0+
- PHP 8.1+ with standard `xmlwriter` and `iconv` extensions enabled

## Installation

### Option 1: Install via ZIP upload

1. Package the `plugins/wordpress-pay-button/` folder as `stellar-tags-pay-button.zip` (containing `stellar-tags-pay-button.php`, `uninstall.php`, `readme.txt`, `includes/`, `blocks/`, and `lib/`).
2. In your WordPress admin dashboard, navigate to **Plugins -> Add New -> Upload Plugin**.
3. Upload the ZIP file and click **Install Now**, then **Activate Plugin**.

### Option 2: Install manually into `wp-content/plugins`

1. Copy `plugins/wordpress-pay-button/` into `wp-content/plugins/stellar-tags-pay-button/`.
2. Activate **Stellar Tags Pay Button** from the WordPress **Plugins** screen (or run `wp plugin activate stellar-tags-pay-button`).

No Composer step or Node.js build step is required on your WordPress host because the QR code library is bundled under `lib/` and the block editor script uses standard WordPress core packages.

## Configuration

1. Go to **Settings -> Stellar Tags** in wp-admin (requires the `manage_options` capability).
2. Review or customize the **Payment Dashboard URL** (defaults to `https://stellar-tags.vercel.app`). Payment links follow the Stellar Tags checkout convention:

   ```text
   <dashboard_url>/pay/<local_tag>?amount=<amount>&asset=<CODE:ISSUER>&memo=<memo>&memoType=<text|id|hash>
   ```

3. Optionally set a **Default Stellar Tag**, **Default Asset**, **Default Button Label**, **Default Theme**, and **QR Code** settings.

## Shortcode Usage

Basic fixed-amount tip button:

```text
[stellar_tags_pay tag="alice" amount="10" label="Tip me"]
```

Open-amount button (payer chooses the amount on the checkout page) with a locally generated QR code:

```text
[stellar_tags_pay tag="alice" label="Pay me with Stellar Tags" show_qr="true" qr_size="200"]
```

Issued asset with memo and custom theme:

```text
[stellar_tags_pay tag="alice" amount="25.5" asset="USDC:G..." memo="invoice-42" memo_type="text" theme="blue" show_qr="true"]
```

### Shortcode Attributes

| Attribute | Default | Description |
| --- | --- | --- |
| `tag` | Settings default | Stellar Tag (`alice` or `alice*domain.com`). Local part is routed to `/pay/<tag>`. |
| `amount` | *(empty)* | Optional positive decimal with up to 7 decimal places. Omit to let the payer enter an amount. |
| `asset` | `XLM` | `XLM` (omitted from URL) or issued asset `CODE:G...`. |
| `memo` | *(empty)* | Optional Stellar transaction memo. |
| `memo_type` | `text` (when memo set) | `text` (<= 28 bytes), `id` (unsigned 64-bit integer), or `hash` (64 hex chars). |
| `label` | `Pay me with Stellar Tags` | Visible button text. |
| `theme` | `dark` | Visual theme: `dark`, `blue`, `light`, or `outline`. |
| `show_qr` | `false` | `true` or `false` to render a server-generated inline SVG QR code. |
| `qr_size` | `180` | QR code pixel dimension, clamped between `128` and `512`. |
| `new_tab` | `true` | Opens checkout in a new tab with `rel="noopener noreferrer"`. |
| `dashboard_url` | `https://stellar-tags.vercel.app` | Optional per-button override for the Stellar Tags checkout origin. |
| `request_id` | *(empty)* | Optional saved payment request identifier (`requestId`). |
| `class` | *(empty)* | Optional extra sanitized CSS class names. |

## Gutenberg Block Usage

1. Open any post or page in the WordPress Block Editor.
2. Click **+** and search for **Stellar Tags Pay Button** (`stellar-tags/pay-button`).
3. Configure **Stellar Tag**, **Amount**, **Button Label**, **Asset**, **Memo**, **Theme**, and **Display QR Code** in the right-hand block inspector panel.
4. Preview the live server-rendered button and QR code directly in the editor.

## Screenshots

### Button Themes and Locally Generated QR Code

![Payment button themes and locally generated SVG QR code](assets/screenshots/button-and-qr-preview.svg)

### Gutenberg Block Editor (`stellar-tags/pay-button`)

![Gutenberg Block Editor inspector controls and live preview](assets/screenshots/gutenberg-block-editor.svg)

### WordPress Admin Settings (`Settings -> Stellar Tags`)

![WordPress Settings page for Stellar Tags Pay Button](assets/screenshots/admin-settings-page.svg)

## Development & Testing

```bash
cd plugins/wordpress-pay-button

# PHP syntax check
find . -name '*.php' -not -path './vendor/*' -print0 | xargs -0 -n1 php -l

# Install PHPUnit dev dependencies and run unit tests
composer install
vendor/bin/phpunit
```

### WordPress Plugin Check

```bash
wp plugin check stellar-tags-pay-button \
  --require=./wp-content/plugins/plugin-check/cli.php \
  --use-pcpignore \
  --categories=general,plugin_repo,security,performance,accessibility
```

## Licensing

This plugin is licensed under **GPL-3.0-or-later**. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for the BSD-2-Clause licenses of the bundled QR code libraries (`BaconQrCode` and `DASPRiD/Enum`).
