<?php
/**
 * Payment URL validation and construction for Stellar Tags.
 *
 * Mirrors the canonical URL conventions in:
 * - stellar-payment-platform/src/utils/paymentLink.js
 * - payment-dashboard/src/lib/paymentLinks.js
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Validates payment parameters and builds Stellar Tags checkout URLs.
 */
final class UrlBuilder {

	/**
	 * Maximum unsigned 64-bit integer value for MEMO_ID.
	 */
	private const MAX_UINT64 = '18446744073709551615';

	/**
	 * Allowed memo types matching Stellar Tags API conventions.
	 *
	 * @var array<int, string>
	 */
	public const VALID_MEMO_TYPES = array( 'text', 'id', 'hash' );

	/**
	 * Normalizes and validates a dashboard base URL.
	 *
	 * Requires HTTPS, except http://localhost and http://127.0.0.1 for local development.
	 *
	 * @param string $url Raw base URL.
	 * @return string|null Normalized base URL without trailing slash, or null if invalid.
	 */
	public static function normalize_base_url( string $url ): ?string {
		$trimmed = trim( $url );
		if ( '' === $trimmed ) {
			return null;
		}

		// Reject control characters or whitespace inside the URL.
		if ( 1 === preg_match( '/[\x00-\x20\x7F]/', $trimmed ) ) {
			return null;
		}

		$parts = function_exists( 'wp_parse_url' ) ? wp_parse_url( $trimmed ) : parse_url( $trimmed );
		if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) ) {
			return null;
		}

		// Disallow credentials, query strings, or fragments in the base URL.
		if ( isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['query'] ) || isset( $parts['fragment'] ) ) {
			return null;
		}

		$scheme = strtolower( (string) $parts['scheme'] );
		$host   = strtolower( (string) $parts['host'] );

		$is_local_http = ( 'http' === $scheme && in_array( $host, array( 'localhost', '127.0.0.1' ), true ) );
		if ( 'https' !== $scheme && ! $is_local_http ) {
			return null;
		}

		if ( 1 !== preg_match( '/^[a-z0-9.-]+$/', $host ) ) {
			return null;
		}

		$port = '';
		if ( isset( $parts['port'] ) ) {
			$port_num = (int) $parts['port'];
			if ( $port_num < 1 || $port_num > 65535 ) {
				return null;
			}
			$port = ':' . $port_num;
		}

		$path = '';
		if ( isset( $parts['path'] ) && '' !== $parts['path'] && '/' !== $parts['path'] ) {
			$clean_path = rtrim( (string) $parts['path'], '/' );
			if ( str_contains( $clean_path, '..' ) || 1 !== preg_match( '#^/[A-Za-z0-9/_-]+$#', $clean_path ) ) {
				return null;
			}
			$path = $clean_path;
		}

		return $scheme . '://' . $host . $port . $path;
	}

	/**
	 * Normalizes a Stellar Tag (either `alice` or `alice*domain.com`).
	 *
	 * @param string $tag Raw tag input.
	 * @return string|null Lowercase validated tag, or null if invalid.
	 */
	public static function normalize_tag( string $tag ): ?string {
		$trimmed = strtolower( trim( $tag ) );
		if ( '' === $trimmed ) {
			return null;
		}

		if ( str_contains( $trimmed, '*' ) ) {
			$parts = explode( '*', $trimmed );
			if ( count( $parts ) !== 2 ) {
				return null;
			}

			list( $local, $domain ) = $parts;
			if ( ! self::is_valid_local_tag( $local ) ) {
				return null;
			}

			if ( 'localhost' !== $domain && 1 !== preg_match( '/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/', $domain ) ) {
				return null;
			}

			return $local . '*' . $domain;
		}

		if ( ! self::is_valid_local_tag( $trimmed ) ) {
			return null;
		}

		return $trimmed;
	}

	/**
	 * Extracts the local username portion of a Stellar Tag for the `/pay/<localTag>` route.
	 *
	 * @param string $tag Raw tag input.
	 * @return string|null Lowercase local tag, or null if invalid.
	 */
	public static function extract_local_tag( string $tag ): ?string {
		$normalized = self::normalize_tag( $tag );
		if ( null === $normalized ) {
			return null;
		}

		$parts = explode( '*', $normalized, 2 );
		return $parts[0];
	}

	/**
	 * Validates a positive decimal payment amount with at most 7 decimal places (Stellar precision).
	 *
	 * @param string $amount Raw amount string.
	 * @return string|null Normalized amount string, or null if invalid.
	 */
	public static function normalize_amount( string $amount ): ?string {
		$trimmed = trim( $amount );
		if ( '' === $trimmed ) {
			return null;
		}

		if ( 1 !== preg_match( '/^\d+(?:\.\d{1,7})?$/', $trimmed ) ) {
			return null;
		}

		// Ensure the value is strictly greater than zero without floating-point rounding bugs.
		if ( 1 !== preg_match( '/[1-9]/', $trimmed ) ) {
			return null;
		}

		return $trimmed;
	}

	/**
	 * Validates and normalizes an asset identifier (`XLM`, `native`, or `CODE:G...`).
	 *
	 * @param string $asset Raw asset identifier.
	 * @return string|null Normalized asset string (`XLM` or `CODE:ISSUER`), or null if invalid.
	 */
	public static function normalize_asset( string $asset ): ?string {
		$trimmed = trim( $asset );
		if ( '' === $trimmed || 'xlm' === strtolower( $trimmed ) || 'native' === strtolower( $trimmed ) ) {
			return 'XLM';
		}

		$parts = explode( ':', $trimmed );
		if ( count( $parts ) !== 2 ) {
			return null;
		}

		list( $code, $issuer ) = $parts;
		if ( 1 !== preg_match( '/^[A-Za-z0-9]{1,12}$/', $code ) ) {
			return null;
		}

		if ( 1 !== preg_match( '/^G[A-Z2-7]{55}$/', $issuer ) ) {
			return null;
		}

		return $code . ':' . $issuer;
	}

	/**
	 * Validates optional memo and memoType fields matching Stellar constraints.
	 *
	 * @param string $memo      Raw memo value.
	 * @param string $memo_type Raw memo type (`text`, `id`, `hash`, or empty).
	 * @return array{memo: string, memo_type: string}|null Normalized memo pair, or null if invalid.
	 */
	public static function validate_memo( string $memo, string $memo_type ): ?array {
		$trimmed_memo = trim( $memo );
		$trimmed_type = strtolower( trim( $memo_type ) );

		if ( '' === $trimmed_memo && '' === $trimmed_type ) {
			return array(
				'memo'      => '',
				'memo_type' => '',
			);
		}

		if ( '' === $trimmed_memo && '' !== $trimmed_type ) {
			return null;
		}

		if ( '' === $trimmed_type ) {
			$trimmed_type = 'text';
		}

		if ( ! in_array( $trimmed_type, self::VALID_MEMO_TYPES, true ) ) {
			return null;
		}

		if ( 'text' === $trimmed_type && strlen( $trimmed_memo ) > 28 ) {
			return null;
		}

		if ( 'id' === $trimmed_type ) {
			if ( 1 !== preg_match( '/^\d+$/', $trimmed_memo ) ) {
				return null;
			}
			$stripped = ltrim( $trimmed_memo, '0' );
			if ( '' === $stripped ) {
				$stripped = '0';
			}
			if ( strlen( $stripped ) > strlen( self::MAX_UINT64 ) ) {
				return null;
			}
			if ( strlen( $stripped ) === strlen( self::MAX_UINT64 ) && strcmp( $stripped, self::MAX_UINT64 ) > 0 ) {
				return null;
			}
		}

		if ( 'hash' === $trimmed_type && 1 !== preg_match( '/^[0-9a-fA-F]{64}$/', $trimmed_memo ) ) {
			return null;
		}

		return array(
			'memo'      => $trimmed_memo,
			'memo_type' => $trimmed_type,
		);
	}

	/**
	 * Builds a canonical Stellar Tags checkout URL from input arguments.
	 *
	 * @param array<string, mixed> $args {
	 *     @type string $base_url   Base dashboard URL (defaults to Options::DEFAULT_DASHBOARD_URL).
	 *     @type string $tag        Required Stellar Tag (e.g. `alice` or `alice*stellartags.org`).
	 *     @type string $amount     Optional fixed payment amount (up to 7 decimal places).
	 *     @type string $asset      Optional asset (`XLM` or `CODE:G...`).
	 *     @type string $memo       Optional transaction memo.
	 *     @type string $memo_type  Optional memo type (`text`, `id`, `hash`).
	 *     @type string $request_id Optional payment request ID.
	 * }
	 * @return array{url: ?string, error: ?string, normalized: array<string, string>}
	 */
	public static function build( array $args ): array {
		$raw_base_url   = isset( $args['base_url'] ) && is_scalar( $args['base_url'] )
			? (string) $args['base_url']
			: Options::DEFAULT_DASHBOARD_URL;
		$raw_tag        = isset( $args['tag'] ) && is_scalar( $args['tag'] ) ? (string) $args['tag'] : '';
		$raw_amount     = isset( $args['amount'] ) && is_scalar( $args['amount'] ) ? trim( (string) $args['amount'] ) : '';
		$raw_asset      = isset( $args['asset'] ) && is_scalar( $args['asset'] ) ? (string) $args['asset'] : 'XLM';
		$raw_memo       = isset( $args['memo'] ) && is_scalar( $args['memo'] ) ? (string) $args['memo'] : '';
		$raw_memo_type  = isset( $args['memo_type'] ) && is_scalar( $args['memo_type'] ) ? (string) $args['memo_type'] : '';
		$raw_request_id = isset( $args['request_id'] ) && is_scalar( $args['request_id'] ) ? trim( (string) $args['request_id'] ) : '';

		$base_url = self::normalize_base_url( $raw_base_url );
		if ( null === $base_url ) {
			return self::failure( __( 'Invalid Stellar Tags dashboard URL.', 'stellar-tags-pay-button' ) );
		}

		$full_tag  = self::normalize_tag( $raw_tag );
		$local_tag = self::extract_local_tag( $raw_tag );
		if ( null === $full_tag || null === $local_tag ) {
			return self::failure( __( 'A valid Stellar Tag is required (alphanumeric characters, e.g. alice).', 'stellar-tags-pay-button' ) );
		}

		$amount = '';
		if ( '' !== $raw_amount ) {
			$validated_amount = self::normalize_amount( $raw_amount );
			if ( null === $validated_amount ) {
				return self::failure( __( 'Amount must be a positive number with at most 7 decimal places.', 'stellar-tags-pay-button' ) );
			}
			$amount = $validated_amount;
		}

		$asset = self::normalize_asset( $raw_asset );
		if ( null === $asset ) {
			return self::failure( __( 'Asset must be XLM or CODE:ISSUER with a valid Stellar G... issuer address.', 'stellar-tags-pay-button' ) );
		}

		$memo_pair = self::validate_memo( $raw_memo, $raw_memo_type );
		if ( null === $memo_pair ) {
			return self::failure( __( 'Memo or memo type is invalid for Stellar transactions.', 'stellar-tags-pay-button' ) );
		}

		$request_id = '';
		if ( '' !== $raw_request_id ) {
			if ( 1 !== preg_match( '/^[A-Za-z0-9_-]{1,64}$/', $raw_request_id ) ) {
				return self::failure( __( 'Invalid payment request ID.', 'stellar-tags-pay-button' ) );
			}
			$request_id = $raw_request_id;
		}

		$query = array();
		if ( '' !== $amount ) {
			$query['amount'] = $amount;
		}
		if ( 'XLM' !== $asset ) {
			$query['asset'] = $asset;
		}
		if ( '' !== $memo_pair['memo'] ) {
			$query['memo']     = $memo_pair['memo'];
			$query['memoType'] = $memo_pair['memo_type'];
		}
		if ( '' !== $request_id ) {
			$query['requestId'] = $request_id;
		}

		$url = $base_url . '/pay/' . rawurlencode( $local_tag );
		if ( ! empty( $query ) ) {
			$url .= '?' . http_build_query( $query, '', '&', PHP_QUERY_RFC3986 );
		}

		return array(
			'url'        => $url,
			'error'      => null,
			'normalized' => array(
				'base_url'   => $base_url,
				'tag'        => $full_tag,
				'local_tag'  => $local_tag,
				'amount'     => $amount,
				'asset'      => $asset,
				'memo'       => $memo_pair['memo'],
				'memo_type'  => $memo_pair['memo_type'],
				'request_id' => $request_id,
			),
		);
	}

	/**
	 * Checks whether a local tag part matches Stellar Tags rules.
	 */
	private static function is_valid_local_tag( string $local ): bool {
		return 1 === preg_match( '/^[a-z0-9]{1,64}$/', $local );
	}

	/**
	 * Builds a standardized error result array.
	 *
	 * @param string $message Translated error message.
	 * @return array{url: ?string, error: ?string, normalized: array<string, string>}
	 */
	private static function failure( string $message ): array {
		return array(
			'url'        => null,
			'error'      => $message,
			'normalized' => array(),
		);
	}
}
