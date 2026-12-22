<?php
/**
 * Unit tests for server-side SVG QR generation.
 *
 * @package StellarTags\PayButton\Tests
 */

declare(strict_types=1);

namespace StellarTags\PayButton\Tests;

use PHPUnit\Framework\TestCase;
use StellarTags\PayButton\QrGenerator;

final class QrGeneratorTest extends TestCase {

	protected function setUp(): void {
		\StpbTestState::reset();
	}

	public function test_generates_inline_svg_locally_for_payment_url(): void {
		$url = 'https://stellar-tags.vercel.app/pay/alice?amount=10';
		$svg = QrGenerator::generate_svg( $url, 200 );

		$this->assertNotSame( '', $svg );
		$this->assertStringStartsWith( '<svg ', $svg );
		$this->assertStringEndsWith( '</svg>', $svg );
		$this->assertStringNotContainsString( '<?xml', $svg );
		$this->assertStringContainsString( 'width="200"', $svg );
		$this->assertStringContainsString( 'height="200"', $svg );
		$this->assertStringContainsString( '<path', $svg );
		$this->assertStringContainsString( 'aria-hidden="true"', $svg );
	}

	public function test_output_is_deterministic_and_varies_by_payload(): void {
		$svg_a1 = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/alice?amount=10', 180 );
		$svg_a2 = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/alice?amount=10', 180 );
		$svg_b  = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/bob?amount=25', 180 );

		$this->assertSame( $svg_a1, $svg_a2 );
		$this->assertNotSame( $svg_a1, $svg_b );
	}

	public function test_clamps_qr_dimensions_to_supported_bounds(): void {
		$too_small = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/alice', 32 );
		$too_large = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/alice', 2048 );

		$this->assertStringContainsString( 'width="128"', $too_small );
		$this->assertStringContainsString( 'width="512"', $too_large );
	}

	public function test_returns_empty_string_for_empty_payload(): void {
		$this->assertSame( '', QrGenerator::generate_svg( '' ) );
		$this->assertSame( '', QrGenerator::generate_svg( '   ' ) );
	}

	public function test_kses_allowlist_preserves_generated_svg_and_strips_scripts(): void {
		$svg       = QrGenerator::generate_svg( 'https://stellar-tags.vercel.app/pay/alice?amount=5', 180 );
		$sanitized = wp_kses( $svg, QrGenerator::allowed_svg_html() );

		$this->assertStringContainsString( '<svg', $sanitized );
		$this->assertStringContainsString( '<path', $sanitized );

		$malicious = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect x="0" y="0" width="10" height="10" onclick="alert(3)"/></svg>';
		$cleaned   = wp_kses( $malicious, QrGenerator::allowed_svg_html() );

		$this->assertStringNotContainsString( '<script', $cleaned );
		$this->assertStringNotContainsString( 'onload', $cleaned );
		$this->assertStringNotContainsString( 'onclick', $cleaned );
		$this->assertStringContainsString( '<rect', $cleaned );
	}
}
