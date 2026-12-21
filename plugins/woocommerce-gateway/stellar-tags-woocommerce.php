<?php
/**
 * Plugin Name: Stellar Tags for WooCommerce
 * Description: Accept Stellar payments by tag through SEP-0007 payment URIs.
 * Version: 1.0.0
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * WC requires at least: 8.0
 * WC tested up to: 10.0
 * Text Domain: stellar-tags-woocommerce
 *
 * @package StellarTagsWooCommerce
 */

defined( 'ABSPATH' ) || exit;

add_action(
	'plugins_loaded',
	static function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			return;
		}

		require_once __DIR__ . '/includes/class-stellar-tags-payment-uri.php';
		require_once __DIR__ . '/includes/class-wc-gateway-stellar-tags.php';

		add_filter(
			'woocommerce_payment_gateways',
			static function ( $gateways ) {
				$gateways[] = 'WC_Gateway_Stellar_Tags';
				return $gateways;
			}
		);
	}
);

add_action(
	'before_woocommerce_init',
	static function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
				'custom_order_tables',
				__FILE__,
				true
			);
		}
	}
);
