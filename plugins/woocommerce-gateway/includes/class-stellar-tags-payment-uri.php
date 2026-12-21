<?php
/**
 * Formatting helpers for Stellar Tags payment requests.
 *
 * @package StellarTagsWooCommerce
 */

defined( 'ABSPATH' ) || exit;

final class Stellar_Tags_Payment_URI {
	const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

	/**
	 * Format a decimal amount to Stellar's seven decimal places without floats.
	 *
	 * @param string|int|float $amount Amount to format.
	 * @return string
	 */
	public static function format_amount( $amount ) {
		$value = trim( (string) $amount );
		if ( ! preg_match( '/^\d+(?:\.\d+)?$/', $value ) || (float) $value <= 0 ) {
			throw new InvalidArgumentException( 'The payment amount must be a positive decimal.' );
		}

		$parts    = explode( '.', $value, 2 );
		$whole    = $parts[0];
		$fraction = isset( $parts[1] ) ? $parts[1] : '';

		if ( strlen( $fraction ) > 7 ) {
			$round_up = (int) $fraction[7] >= 5;
			$fraction = substr( $fraction, 0, 7 );

			if ( $round_up ) {
				$digits = str_split( str_pad( $fraction, 7, '0' ) );
				for ( $index = 6; $index >= 0; --$index ) {
					if ( '9' !== $digits[ $index ] ) {
						++$digits[ $index ];
						break;
					}
					$digits[ $index ] = '0';
				}
				if ( '0' === implode( '', $digits ) ) {
					$whole = self::increment_integer_string( $whole );
				}
				$fraction = implode( '', $digits );
			}
		}

		return $whole . '.' . str_pad( $fraction, 7, '0' );
	}

	/**
	 * Build the memo used to match a payment with an order.
	 *
	 * @param int $order_id WooCommerce order ID.
	 * @return string
	 */
	public static function order_memo( $order_id ) {
		return 'wc' . abs( (int) $order_id );
	}

	/**
	 * Build a SEP-0007 pay URI.
	 *
	 * @param string $destination Stellar account public key.
	 * @param string $amount Formatted decimal amount.
	 * @param string $asset_code Asset code, or XLM.
	 * @param string $asset_issuer Asset issuer for non-native assets.
	 * @param string $memo Text memo.
	 * @param string $network Stellar network.
	 * @return string
	 */
	public static function build_uri( $destination, $amount, $asset_code, $asset_issuer, $memo, $network ) {
		if ( ! preg_match( '/^G[A-Z2-7]{55}$/', $destination ) ) {
			throw new InvalidArgumentException( 'The resolved destination is not a valid Stellar public key.' );
		}
		if ( ! in_array( $network, array( 'testnet', 'public' ), true ) ) {
			throw new InvalidArgumentException( 'The Stellar network is not supported.' );
		}
		if ( ! preg_match( '/^[A-Za-z0-9]{1,12}$/', $asset_code ) ) {
			throw new InvalidArgumentException( 'The asset code must contain 1 to 12 letters or numbers.' );
		}
		if ( 'XLM' !== $asset_code && ( '' === $asset_issuer || ! preg_match( '/^G[A-Z2-7]{55}$/', $asset_issuer ) ) ) {
			throw new InvalidArgumentException( 'A valid issuer is required for non-XLM assets.' );
		}

		$params = array(
			'destination' => $destination,
			'amount'      => self::format_amount( $amount ),
		);
		if ( 'XLM' !== $asset_code ) {
			$params['asset_code']   = $asset_code;
			$params['asset_issuer'] = $asset_issuer;
		}
		$params['memo']      = $memo;
		$params['memo_type'] = 'MEMO_TEXT';
		if ( 'testnet' === $network ) {
			$params['network_passphrase'] = self::TESTNET_PASSPHRASE;
		}

		$query = array();
		foreach ( $params as $key => $value ) {
			$query[] = rawurlencode( $key ) . '=' . rawurlencode( $value );
		}

		return 'web+stellar:pay?' . implode( '&', $query );
	}

	/**
	 * Increment a non-negative integer represented as a string.
	 *
	 * @param string $integer Integer string.
	 * @return string
	 */
	private static function increment_integer_string( $integer ) {
		$digits = str_split( $integer );
		for ( $index = count( $digits ) - 1; $index >= 0; --$index ) {
			if ( '9' !== $digits[ $index ] ) {
				++$digits[ $index ];
				return implode( '', $digits );
			}
			$digits[ $index ] = '0';
		}
		return '1' . implode( '', $digits );
	}
}
