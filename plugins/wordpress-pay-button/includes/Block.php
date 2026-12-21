<?php
/**
 * Dynamic Gutenberg block registration for stellar-tags/pay-button.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers and renders the stellar-tags/pay-button Gutenberg block.
 */
final class Block {

	/**
	 * Registered Gutenberg block name.
	 */
	public const BLOCK_NAME = 'stellar-tags/pay-button';

	/**
	 * Hooks block registration onto WordPress init.
	 */
	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	/**
	 * Registers block scripts, styles, and block.json metadata.
	 */
	public function register_block(): void {
		if ( ! function_exists( 'register_block_type' ) ) {
			return;
		}

		if ( ! wp_style_is( 'stpb-pay-button', 'registered' ) ) {
			wp_register_style(
				'stpb-pay-button',
				STPB_PLUGIN_URL . 'blocks/pay-button/style.css',
				array(),
				STPB_VERSION
			);
		}

		wp_register_style(
			'stpb-pay-button-editor',
			STPB_PLUGIN_URL . 'blocks/pay-button/editor.css',
			array( 'stpb-pay-button' ),
			STPB_VERSION
		);

		wp_register_script(
			'stpb-pay-button-editor',
			STPB_PLUGIN_URL . 'blocks/pay-button/editor.js',
			array(
				'wp-blocks',
				'wp-block-editor',
				'wp-components',
				'wp-element',
				'wp-i18n',
				'wp-server-side-render',
			),
			STPB_VERSION,
			true
		);

		if ( function_exists( 'wp_set_script_translations' ) ) {
			wp_set_script_translations( 'stpb-pay-button-editor', 'stellar-tags-pay-button' );
		}

		register_block_type(
			STPB_PLUGIN_DIR . 'blocks/pay-button',
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Server-side render callback shared with the [stellar_tags_pay] shortcode.
	 *
	 * @param array<string, mixed> $attributes Block attributes.
	 * @return string Safe, escaped HTML.
	 */
	public function render( array $attributes ): string {
		$has_wrapper_helper = function_exists( 'get_block_wrapper_attributes' );

		$show_qr = '';
		if ( array_key_exists( 'showQr', $attributes ) && null !== $attributes['showQr'] && '' !== $attributes['showQr'] ) {
			$show_qr = Options::to_bool( $attributes['showQr'] );
		}

		$qr_size = '';
		if ( isset( $attributes['qrSize'] ) && is_numeric( $attributes['qrSize'] ) && (int) $attributes['qrSize'] > 0 ) {
			$qr_size = (int) $attributes['qrSize'];
		}

		$new_tab = '';
		if ( array_key_exists( 'newTab', $attributes ) && null !== $attributes['newTab'] && '' !== $attributes['newTab'] ) {
			$new_tab = Options::to_bool( $attributes['newTab'] );
		}

		$mapped = array(
			'tag'           => isset( $attributes['tag'] ) ? (string) $attributes['tag'] : '',
			'amount'        => isset( $attributes['amount'] ) ? (string) $attributes['amount'] : '',
			'asset'         => isset( $attributes['asset'] ) ? (string) $attributes['asset'] : '',
			'memo'          => isset( $attributes['memo'] ) ? (string) $attributes['memo'] : '',
			'memo_type'     => isset( $attributes['memoType'] ) ? (string) $attributes['memoType'] : '',
			'label'         => isset( $attributes['label'] ) ? (string) $attributes['label'] : '',
			'theme'         => isset( $attributes['theme'] ) ? (string) $attributes['theme'] : '',
			'show_qr'       => $show_qr,
			'qr_size'       => $qr_size,
			'new_tab'       => $new_tab,
			'dashboard_url' => isset( $attributes['dashboardUrl'] ) ? (string) $attributes['dashboardUrl'] : '',
			// Avoid duplicating Gutenberg's Additional CSS class(es) when get_block_wrapper_attributes() adds them.
			'className'     => ! $has_wrapper_helper && isset( $attributes['className'] ) ? (string) $attributes['className'] : '',
		);

		$inner = Renderer::render( $mapped );
		if ( '' === $inner ) {
			return '';
		}

		if ( $has_wrapper_helper ) {
			$wrapper_attributes = get_block_wrapper_attributes( array( 'class' => 'stpb-block-wrapper' ) );
			return '<div ' . $wrapper_attributes . '>' . $inner . '</div>';
		}

		return $inner;
	}
}
