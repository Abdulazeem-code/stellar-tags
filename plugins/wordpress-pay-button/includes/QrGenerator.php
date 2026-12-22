<?php
/**
 * Server-side SVG QR code generation using locally bundled BaconQrCode.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

use BaconQrCode\Common\ErrorCorrectionLevel;
use BaconQrCode\Renderer\Image\SvgImageBackEnd;
use BaconQrCode\Renderer\ImageRenderer;
use BaconQrCode\Renderer\RendererStyle\RendererStyle;
use BaconQrCode\Writer;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Generates deterministic, self-contained inline SVG QR codes on the server.
 */
final class QrGenerator {

	/**
	 * Cache group used with the WordPress object cache.
	 */
	private const CACHE_GROUP = 'stpb_qr';

	/**
	 * Generates an inline SVG QR code for the given payload string.
	 *
	 * Uses the locally bundled BaconQrCode library with SvgImageBackEnd so no
	 * external QR API or GD/Imagick image extension is required.
	 *
	 * @param string $payload Data to encode (typically a validated Stellar Tags payment URL).
	 * @param int    $size    Desired width/height in pixels (clamped to 128..512).
	 * @return string Inline `<svg>...</svg>` markup, or empty string on error.
	 */
	public static function generate_svg( string $payload, int $size = Options::DEFAULT_QR_SIZE ): string {
		$trimmed = trim( $payload );
		if ( '' === $trimmed ) {
			return '';
		}

		$clamped_size = max( Options::MIN_QR_SIZE, min( Options::MAX_QR_SIZE, $size ) );
		$cache_key    = 'qr_' . hash( 'sha256', $trimmed . '|' . $clamped_size );

		if ( function_exists( 'wp_cache_get' ) ) {
			$cached = wp_cache_get( $cache_key, self::CACHE_GROUP );
			if ( is_string( $cached ) && '' !== $cached ) {
				return $cached;
			}
		}

		if ( ! class_exists( Writer::class ) || ! extension_loaded( 'xmlwriter' ) ) {
			return '';
		}

		try {
			$renderer = new ImageRenderer(
				new RendererStyle( $clamped_size, 2 ),
				new SvgImageBackEnd()
			);
			$writer   = new Writer( $renderer );
			$raw_svg  = $writer->writeString( $trimmed, 'UTF-8', ErrorCorrectionLevel::M() );
		} catch ( \Throwable ) {
			return '';
		}

		$svg = self::normalize_inline_svg( $raw_svg );
		if ( '' === $svg ) {
			return '';
		}

		if ( function_exists( 'wp_cache_set' ) ) {
			$ttl = defined( 'HOUR_IN_SECONDS' ) ? HOUR_IN_SECONDS : 3600;
			wp_cache_set( $cache_key, $svg, self::CACHE_GROUP, $ttl );
		}

		return $svg;
	}

	/**
	 * Returns a strict wp_kses() allowlist for SVG elements emitted by SvgImageBackEnd.
	 *
	 * @return array<string, array<string, bool>>
	 */
	public static function allowed_svg_html(): array {
		return array(
			'svg'   => array(
				'xmlns'       => true,
				'version'     => true,
				'width'       => true,
				'height'      => true,
				'viewbox'     => true,
				'viewBox'     => true,
				'role'        => true,
				'aria-hidden' => true,
				'aria-label'  => true,
				'focusable'   => true,
				'class'       => true,
			),
			'g'     => array(
				'transform' => true,
				'fill'      => true,
				'id'        => true,
			),
			'rect'  => array(
				'x'      => true,
				'y'      => true,
				'width'  => true,
				'height' => true,
				'fill'   => true,
			),
			'path'  => array(
				'fill-rule' => true,
				'd'         => true,
				'fill'      => true,
				'transform' => true,
			),
			'defs'  => array(),
			'title' => array(),
		);
	}

	/**
	 * Strips XML prologues and adds accessibility attributes for inline HTML5 embedding.
	 */
	private static function normalize_inline_svg( string $raw_svg ): string {
		$cleaned = preg_replace( '/^\s*<\?xml[^>]*\?>\s*/i', '', $raw_svg );
		if ( ! is_string( $cleaned ) ) {
			return '';
		}

		$cleaned = trim( $cleaned );
		if ( ! str_starts_with( $cleaned, '<svg' ) ) {
			return '';
		}

		// Mark the raw SVG decorative because the surrounding caption describes the QR action.
		$updated = preg_replace(
			'/^<svg\b/',
			'<svg role="img" aria-hidden="true" focusable="false"',
			$cleaned,
			1
		);

		return is_string( $updated ) ? $updated : $cleaned;
	}
}
