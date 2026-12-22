<?php
/**
 * Plugin option defaults, retrieval, and sanitization.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Manages persisted settings for Stellar Tags Pay Button.
 */
final class Options {

	/**
	 * WordPress wp_options key.
	 */
	public const OPTION_NAME = 'stpb_settings';

	/**
	 * Default Stellar Tags dashboard base URL.
	 */
	public const DEFAULT_DASHBOARD_URL = 'https://stellar-tags.vercel.app';

	/**
	 * Allowed visual button themes.
	 *
	 * @var array<int, string>
	 */
	public const ALLOWED_THEMES = array( 'dark', 'light', 'blue', 'outline' );

	/**
	 * Untranslated fallback button label string.
	 */
	public const DEFAULT_LABEL = 'Pay me with Stellar Tags';

	/**
	 * Minimum and maximum allowed QR code pixel dimensions.
	 */
	public const MIN_QR_SIZE     = 128;
	public const MAX_QR_SIZE     = 512;
	public const DEFAULT_QR_SIZE = 180;

	/**
	 * Returns default option values without invoking translation functions early.
	 *
	 * Leaving `default_label` empty ensures activation hooks do not trigger
	 * just-in-time textdomain loading before `init` and allows the fallback
	 * label to be translated dynamically at render time.
	 *
	 * @return array<string, mixed>
	 */
	public static function defaults(): array {
		return array(
			'dashboard_url' => self::DEFAULT_DASHBOARD_URL,
			'default_tag'   => '',
			'default_asset' => 'XLM',
			'default_label' => '',
			'default_theme' => 'dark',
			'show_qr'       => false,
			'qr_size'       => self::DEFAULT_QR_SIZE,
			'open_new_tab'  => true,
		);
	}

	/**
	 * Returns the localized fallback button label.
	 *
	 * Call only at render/admin time (after `init`), never during activation.
	 */
	public static function default_label(): string {
		return __( 'Pay me with Stellar Tags', 'stellar-tags-pay-button' );
	}

	/**
	 * Retrieves stored options merged with defaults.
	 *
	 * @return array<string, mixed>
	 */
	public static function get_all(): array {
		$stored = get_option( self::OPTION_NAME, array() );
		if ( ! is_array( $stored ) ) {
			$stored = array();
		}

		return array_merge( self::defaults(), $stored );
	}

	/**
	 * Retrieves a single option value with default fallback.
	 *
	 * @param string $key Option key.
	 * @return mixed
	 */
	public static function get( string $key ): mixed {
		$all = self::get_all();
		return $all[ $key ] ?? null;
	}

	/**
	 * Sanitizes settings submitted via the WordPress Settings API.
	 *
	 * @param mixed $raw Raw submitted input.
	 * @return array<string, mixed>
	 */
	public static function sanitize( mixed $raw ): array {
		$defaults = self::defaults();
		if ( ! is_array( $raw ) ) {
			return $defaults;
		}

		$sanitized = $defaults;

		// Dashboard URL.
		$raw_url = isset( $raw['dashboard_url'] ) && is_scalar( $raw['dashboard_url'] )
			? trim( (string) $raw['dashboard_url'] )
			: '';
		if ( '' === $raw_url ) {
			$sanitized['dashboard_url'] = self::DEFAULT_DASHBOARD_URL;
		} else {
			$validated_url = UrlBuilder::normalize_base_url( $raw_url );
			if ( null !== $validated_url ) {
				$sanitized['dashboard_url'] = $validated_url;
			} else {
				self::add_validation_error(
					'stpb_invalid_dashboard_url',
					__( 'Dashboard URL must be a valid HTTPS URL (or HTTP localhost for local development). Reverted to the previous valid value.', 'stellar-tags-pay-button' )
				);
				$existing                   = self::get( 'dashboard_url' );
				$sanitized['dashboard_url'] = is_string( $existing ) && '' !== $existing
					? $existing
					: self::DEFAULT_DASHBOARD_URL;
			}
		}

		// Default tag.
		$raw_tag = isset( $raw['default_tag'] ) && is_scalar( $raw['default_tag'] )
			? trim( (string) $raw['default_tag'] )
			: '';
		if ( '' === $raw_tag ) {
			$sanitized['default_tag'] = '';
		} else {
			$validated_tag = UrlBuilder::normalize_tag( $raw_tag );
			if ( null !== $validated_tag ) {
				$sanitized['default_tag'] = $validated_tag;
			} else {
				self::add_validation_error(
					'stpb_invalid_default_tag',
					__( 'Default Stellar Tag must use alphanumeric characters (optionally followed by *domain).', 'stellar-tags-pay-button' )
				);
				$existing                 = self::get( 'default_tag' );
				$sanitized['default_tag'] = is_string( $existing ) ? $existing : '';
			}
		}

		// Default asset.
		$raw_asset = isset( $raw['default_asset'] ) && is_scalar( $raw['default_asset'] )
			? trim( (string) $raw['default_asset'] )
			: '';
		if ( '' === $raw_asset ) {
			$sanitized['default_asset'] = 'XLM';
		} else {
			$validated_asset = UrlBuilder::normalize_asset( $raw_asset );
			if ( null !== $validated_asset ) {
				$sanitized['default_asset'] = $validated_asset;
			} else {
				self::add_validation_error(
					'stpb_invalid_default_asset',
					__( 'Default asset must be XLM or CODE:ISSUER where ISSUER is a valid Stellar G... public key.', 'stellar-tags-pay-button' )
				);
				$existing                   = self::get( 'default_asset' );
				$sanitized['default_asset'] = is_string( $existing ) && '' !== $existing ? $existing : 'XLM';
			}
		}

		// Default button label (empty string defers to localized fallback at render time).
		$raw_label                  = isset( $raw['default_label'] ) && is_scalar( $raw['default_label'] )
			? sanitize_text_field( (string) $raw['default_label'] )
			: '';
		$sanitized['default_label'] = $raw_label;

		// Default button theme.
		$raw_theme                  = isset( $raw['default_theme'] ) && is_scalar( $raw['default_theme'] )
			? sanitize_key( (string) $raw['default_theme'] )
			: '';
		$sanitized['default_theme'] = in_array( $raw_theme, self::ALLOWED_THEMES, true )
			? $raw_theme
			: $defaults['default_theme'];

		// Show QR toggle.
		$sanitized['show_qr'] = self::to_bool( $raw['show_qr'] ?? false );

		// QR size clamped between MIN_QR_SIZE and MAX_QR_SIZE.
		$raw_size             = isset( $raw['qr_size'] ) && is_scalar( $raw['qr_size'] )
			? (int) $raw['qr_size']
			: self::DEFAULT_QR_SIZE;
		$sanitized['qr_size'] = max( self::MIN_QR_SIZE, min( self::MAX_QR_SIZE, $raw_size ) );

		// Open in new tab toggle.
		$sanitized['open_new_tab'] = self::to_bool( $raw['open_new_tab'] ?? false );

		return $sanitized;
	}

	/**
	 * Parses common boolean representations from shortcodes, blocks, and forms.
	 *
	 * @param mixed $value Raw value.
	 */
	public static function to_bool( mixed $value ): bool {
		if ( is_bool( $value ) ) {
			return $value;
		}
		if ( is_int( $value ) || is_float( $value ) ) {
			return 0 !== (int) $value;
		}
		if ( is_string( $value ) ) {
			$normalized = strtolower( trim( $value ) );
			return in_array( $normalized, array( '1', 'true', 'yes', 'on' ), true );
		}
		return false;
	}

	/**
	 * Registers a WordPress Settings API error when available.
	 */
	private static function add_validation_error( string $code, string $message ): void {
		if ( function_exists( 'add_settings_error' ) ) {
			add_settings_error( self::OPTION_NAME, $code, $message, 'error' );
		}
	}
}
