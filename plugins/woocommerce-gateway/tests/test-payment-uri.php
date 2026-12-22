<?php

use PHPUnit\Framework\TestCase;

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}

require_once dirname( __DIR__ ) . '/includes/class-stellar-tags-payment-uri.php';

final class Stellar_Tags_Payment_URI_Test extends TestCase {
	public function test_amount_is_rounded_to_seven_decimal_places() {
		$this->assertSame( '12.3400000', Stellar_Tags_Payment_URI::format_amount( '12.34' ) );
		$this->assertSame( '0.1234568', Stellar_Tags_Payment_URI::format_amount( '0.12345675' ) );
		$this->assertSame( '10.0000000', Stellar_Tags_Payment_URI::format_amount( '9.99999996' ) );
	}

	public function test_order_memo_uses_the_order_id_convention() {
		$this->assertSame( 'wc42', Stellar_Tags_Payment_URI::order_memo( 42 ) );
	}

	public function test_uri_includes_encoded_text_memo_and_testnet_and_omits_native_asset_fields() {
		$destination = 'G' . str_repeat( 'A', 55 );
		$uri         = Stellar_Tags_Payment_URI::build_uri(
			$destination,
			'1.25',
			'XLM',
			'',
			'wc42 order',
			'testnet'
		);

		$this->assertSame(
			'web+stellar:pay?destination=' . $destination .
			'&amount=1.2500000&memo=wc42%20order&memo_type=MEMO_TEXT' .
			'&network_passphrase=Test%20SDF%20Network%20%3B%20September%202015',
			$uri
		);
		$this->assertStringNotContainsString( 'asset_code', $uri );
	}
}
