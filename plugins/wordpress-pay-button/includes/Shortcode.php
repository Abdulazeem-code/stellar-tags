<?php
/**
 * Shortcode registration for [stellar_tags_pay].
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Handles the [stellar_tags_pay] WordPress shortcode.
 */
final class Shortcode {

	/**
	 * Primary required shortcode tag.
	 */
	public const TAG = 'stellar_tags_pay';

	/**
	 * Registers the shortcode with WordPress.
	 */
	public function register(): void {
		add_shortcode( self::TAG, array( $this, 'handle' ) );
	}

	/**
	 * Renders the shortcode output.
	 *
	 * Usage: [stellar_tags_pay tag="alice" amount="10" label="Tip me"]
	 *
	 * @param array<string, mixed>|string $atts    Shortcode attributes.
	 * @param string|null                 $content Enclosed shortcode content (unused).
	 * @param string                      $tag     Shortcode tag name.
	 * @return string Escaped HTML output.
	 */
	public function handle( array|string $atts = array(), ?string $content = null, string $tag = self::TAG ): string {
		$raw_atts = is_array( $atts ) ? $atts : array();

		$pairs = array(
			'tag'           => '',
			'amount'        => '',
			'asset'         => '',
			'memo'          => '',
			'memo_type'     => '',
			'label'         => '',
			'theme'         => '',
			'show_qr'       => '',
			'qr_size'       => '',
			'new_tab'       => '',
			'dashboard_url' => '',
			'base_url'      => '',
			'request_id'    => '',
			'class'         => '',
		);

		$normalized = shortcode_atts( $pairs, $raw_atts, $tag );

		return Renderer::render( $normalized );
	}
}
