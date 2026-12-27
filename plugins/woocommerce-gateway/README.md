# Stellar Tags for WooCommerce

Accept WooCommerce orders through Stellar Tags. The gateway creates a SEP-0007 payment URI for the configured tag, places the order on hold, and displays the URI and its QR code on the thank-you page. Payment confirmation is intentionally handled separately.

## Requirements

- WordPress 6.4 or newer
- WooCommerce 8.0 or newer
- PHP 7.4 or newer
- An HTTPS Stellar domain with a published SEP-0002 federation server

## Install and configure

1. Install and activate WooCommerce in WordPress.
2. Copy the `woocommerce-gateway` directory into `wp-content/plugins/` so the main file is at `wp-content/plugins/woocommerce-gateway/stellar-tags-woocommerce.php`.
3. In **Plugins**, activate **Stellar Tags for WooCommerce**.
4. Open **WooCommerce → Settings → Payments → Stellar Tags** and enable the method.
5. Enter the complete store tag in `name*domain` form (for example `store*stellar-tags.onrender.com`). The domain must serve `/.well-known/stellar.toml` with a `FEDERATION_SERVER` URL, and that endpoint must support SEP-0002 name lookups.
6. Leave **Accepted asset code** as `XLM` for native Lumens. For a credit asset, enter its code and issuer public key.
7. Leave **Network** as **Testnet** unless the store is configured for the Stellar public network.
8. Save changes. A test checkout should create an **On hold** order. Its confirmation page contains a QR code and a `web+stellar:pay` URI with a `wc<order_id>` text memo.

The order note records the expected amount (formatted to seven decimal places), asset code, and memo. This plugin does not verify blockchain payments or mark orders paid. The QR image is generated in the customer's browser; the configured federation domain is contacted by the store server during checkout.

## Run unit tests

From this directory, install Composer and PHP 7.4 or newer, then run:

```sh
composer install
composer test
```
