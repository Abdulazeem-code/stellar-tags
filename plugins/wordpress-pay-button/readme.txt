=== Stellar Tags Pay Button ===
Contributors: stellartags
Tags: stellar, payments, qr code, gutenberg, shortcode
Requires at least: 6.0
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 1.0.0
License: GPL-3.0-or-later
License URI: https://www.gnu.org/licenses/gpl-3.0.html

Add "Pay me with Stellar Tags" payment buttons and locally generated SVG QR codes to WordPress via Gutenberg block or shortcode.

== Description ==

Stellar Tags Pay Button lets WordPress site owners accept Stellar network payments using human-readable Stellar Tags (for example `alice` instead of a 56-character `G...` address).

Features:

* Gutenberg block (`stellar-tags/pay-button`) with Inspector controls and live server-side preview.
* Shortcode `[stellar_tags_pay tag="alice" amount="10" label="Tip me"]` sharing the exact same renderer and escaping as the block.
* Server-side SVG QR code generation using a locally bundled copy of BaconQrCode (BSD-2-Clause) with zero external QR code APIs and no GD/Imagick requirement.
* Administrator settings page under Settings -> Stellar Tags to configure the default dashboard URL (defaults to `https://stellar-tags.vercel.app`), default tag, asset, button label, theme, and QR options.
* Strict input validation and WordPress output escaping (`esc_url`, `esc_html`, `esc_attr`, and SVG `wp_kses`).

== Installation ==

1. Copy the `wordpress-pay-button` directory into `/wp-content/plugins/stellar-tags-pay-button/` (or upload a ZIP archive via Plugins -> Add New -> Upload Plugin).
2. Activate the plugin through the Plugins menu in WordPress.
3. Visit Settings -> Stellar Tags to configure your default Payment Dashboard URL and optional default Stellar Tag.
4. Insert the "Stellar Tags Pay Button" block in the Block Editor or add `[stellar_tags_pay tag="alice" amount="10" label="Tip me"]` to any post or page.

== Frequently Asked Questions ==

= Does this plugin send data to any third-party QR code API? =

No. All QR codes are generated locally on your WordPress server as inline SVG markup using the bundled BaconQrCode PHP library.

= Does this plugin store private keys or handle customer funds? =

No. Clicking the button or scanning the QR code directs the payer to your configured Stellar Tags checkout dashboard (`/pay/<tag>`), where they sign the payment in their own Stellar wallet.

= Can I use a self-hosted Stellar Tags dashboard? =

Yes. Go to Settings -> Stellar Tags and update the Payment Dashboard URL to any valid HTTPS origin (or `http://localhost` for local testing).

== Screenshots ==

1. Payment button themes and locally generated SVG QR code preview.
2. Gutenberg Block Editor controls and live preview for `stellar-tags/pay-button`.
3. WordPress Settings -> Stellar Tags administration screen.

== Changelog ==

= 1.0.0 =
* Initial release with `[stellar_tags_pay]` shortcode, `stellar-tags/pay-button` Gutenberg block, server-side SVG QR generation, and Settings API administration page.
