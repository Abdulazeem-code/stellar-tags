<?php
/**
 * Unit tests for UrlBuilder.
 *
 * @package StellarTags\PayButton\Tests
 */

declare(strict_types=1);

namespace StellarTags\PayButton\Tests;

use PHPUnit\Framework\TestCase;
use StellarTags\PayButton\Options;
use StellarTags\PayButton\UrlBuilder;

final class UrlBuilderTest extends TestCase {

	private const VALID_ISSUER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

	public function test_builds_canonical_url_with_default_dashboard_url(): void {
		$result = UrlBuilder::build(
			array(
				'tag'    => 'alice',
				'amount' => '10',
			)
		);

		$this->assertNull( $result['error'] );
		$this->assertSame(
			Options::DEFAULT_DASHBOARD_URL . '/pay/alice?amount=10',
			$result['url']
		);
	}

	public function test_builds_open_amount_url_when_amount_is_omitted(): void {
		$result = UrlBuilder::build(
			array(
				'tag' => 'Alice',
			)
		);

		$this->assertNull( $result['error'] );
		$this->assertSame( 'https://stellar-tags.vercel.app/pay/alice', $result['url'] );
	}

	public function test_strips_federation_domain_from_tag_in_checkout_path(): void {
		$result = UrlBuilder::build(
			array(
				'base_url' => 'https://pay.example.com/',
				'tag'      => 'Alice*stellartags.org',
				'amount'   => '0.5',
			)
		);

		$this->assertNull( $result['error'] );
		$this->assertSame( 'https://pay.example.com/pay/alice?amount=0.5', $result['url'] );
		$this->assertSame( 'alice*stellartags.org', $result['normalized']['tag'] );
		$this->assertSame( 'alice', $result['normalized']['local_tag'] );
	}

	public function test_builds_url_with_issued_asset_memo_and_request_id(): void {
		$result = UrlBuilder::build(
			array(
				'base_url'   => 'https://stellar-tags.vercel.app',
				'tag'        => 'bob',
				'amount'     => '12.3456789',
				'asset'      => 'USDC:' . self::VALID_ISSUER,
				'memo'       => 'invoice-42',
				'memo_type'  => 'text',
				'request_id' => 'req_123',
			)
		);

		$this->assertNull( $result['error'] );
		$this->assertSame(
			'https://stellar-tags.vercel.app/pay/bob?amount=12.3456789&asset=USDC%3A'
			. self::VALID_ISSUER
			. '&memo=invoice-42&memoType=text&requestId=req_123',
			$result['url']
		);
	}

	public function test_allows_http_localhost_and_rejects_non_https_remote_urls(): void {
		$local = UrlBuilder::build(
			array(
				'base_url' => 'http://localhost:3000',
				'tag'      => 'alice',
			)
		);
		$this->assertSame( 'http://localhost:3000/pay/alice', $local['url'] );

		$insecure_urls = array(
			'http://example.com',
			'javascript:alert(1)',
			'data:text/html,<script>alert(1)</script>',
			'ftp://example.com',
			'https://user:pass@example.com',
			'https://example.com?foo=bar',
			'not a url',
		);

		foreach ( $insecure_urls as $bad_url ) {
			$res = UrlBuilder::build(
				array(
					'base_url' => $bad_url,
					'tag'      => 'alice',
				)
			);
			$this->assertNull( $res['url'], 'Expected invalid base URL to be rejected: ' . $bad_url );
			$this->assertNotNull( $res['error'] );
		}
	}

	public function test_rejects_invalid_tags(): void {
		$invalid_tags = array(
			'',
			'   ',
			'../admin',
			'alice/bob',
			'alice<script>',
			'alice" onclick="alert(1)',
			'alice*bad_domain',
			'alice*a*b',
		);

		foreach ( $invalid_tags as $bad_tag ) {
			$res = UrlBuilder::build( array( 'tag' => $bad_tag ) );
			$this->assertNull( $res['url'], 'Expected invalid tag to be rejected: ' . $bad_tag );
		}
	}

	public function test_rejects_invalid_amounts(): void {
		$invalid_amounts = array(
			'0',
			'0.0',
			'0.0000000',
			'-1',
			'1.12345678',
			'1e3',
			'abc',
			'10 XLM',
		);

		foreach ( $invalid_amounts as $bad_amount ) {
			$res = UrlBuilder::build(
				array(
					'tag'    => 'alice',
					'amount' => $bad_amount,
				)
			);
			$this->assertNull( $res['url'], 'Expected invalid amount to be rejected: ' . $bad_amount );
		}
	}

	public function test_validates_assets_and_memos(): void {
		$bad_asset = UrlBuilder::build(
			array(
				'tag'   => 'alice',
				'asset' => 'USDC:GBAD',
			)
		);
		$this->assertNull( $bad_asset['url'] );

		$memo_default_text = UrlBuilder::build(
			array(
				'tag'  => 'alice',
				'memo' => 'order-99',
			)
		);
		$this->assertSame(
			'https://stellar-tags.vercel.app/pay/alice?memo=order-99&memoType=text',
			$memo_default_text['url']
		);

		$memo_too_long = UrlBuilder::build(
			array(
				'tag'       => 'alice',
				'memo'      => str_repeat( 'a', 29 ),
				'memo_type' => 'text',
			)
		);
		$this->assertNull( $memo_too_long['url'] );

		$memo_id_max = UrlBuilder::build(
			array(
				'tag'       => 'alice',
				'memo'      => '18446744073709551615',
				'memo_type' => 'id',
			)
		);
		$this->assertNotNull( $memo_id_max['url'] );

		$memo_id_overflow = UrlBuilder::build(
			array(
				'tag'       => 'alice',
				'memo'      => '18446744073709551616',
				'memo_type' => 'id',
			)
		);
		$this->assertNull( $memo_id_overflow['url'] );

		$memo_hash_valid = UrlBuilder::build(
			array(
				'tag'       => 'alice',
				'memo'      => str_repeat( 'ab', 32 ),
				'memo_type' => 'hash',
			)
		);
		$this->assertNotNull( $memo_hash_valid['url'] );

		$memo_type_without_memo = UrlBuilder::build(
			array(
				'tag'       => 'alice',
				'memo_type' => 'text',
			)
		);
		$this->assertNull( $memo_type_without_memo['url'] );
	}
}
