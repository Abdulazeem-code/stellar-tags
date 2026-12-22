<?php
/**
 * Unit tests for [stellar_tags_pay] shortcode, block renderer parity, and escaping.
 *
 * @package StellarTags\PayButton\Tests
 */

declare(strict_types=1);

namespace StellarTags\PayButton\Tests;

use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use StellarTags\PayButton\Block;
use StellarTags\PayButton\Options;
use StellarTags\PayButton\Shortcode;

final class ShortcodeTest extends TestCase {

	protected function setUp(): void {
		\StpbTestState::reset();
	}

	public function test_registers_required_stellar_tags_pay_shortcode(): void {
		$shortcode = new Shortcode();
		$shortcode->register();

		$this->assertArrayHasKey( 'stellar_tags_pay', \StpbTestState::$shortcodes );
	}

	public function test_renders_required_shortcode_syntax_accurately(): void {
		$shortcode = new Shortcode();
		$html      = $shortcode->handle(
			array(
				'tag'    => 'alice',
				'amount' => '10',
				'label'  => 'Tip me',
			)
		);

		$this->assertStringContainsString( 'href="https://stellar-tags.vercel.app/pay/alice?amount=10"', $html );
		$this->assertStringContainsString( '<span class="stpb-pay-button__label">Tip me</span>', $html );
		$this->assertStringContainsString( '<span class="stpb-pay-button__amount">10 XLM</span>', $html );
		$this->assertStringContainsString( 'target="_blank" rel="noopener noreferrer"', $html );
		$this->assertContains( 'stpb-pay-button', \StpbTestState::$enqueued_styles );
	}

	public function test_inherits_admin_settings_defaults(): void {
		update_option(
			Options::OPTION_NAME,
			array(
				'dashboard_url' => 'https://pay.merchant.example',
				'default_tag'   => 'merchant',
				'default_label' => 'Support Us',
				'default_theme' => 'blue',
				'show_qr'       => true,
				'qr_size'       => 192,
				'open_new_tab'  => false,
			)
		);

		$shortcode = new Shortcode();
		$html      = $shortcode->handle( array() );

		$this->assertStringContainsString( 'href="https://pay.merchant.example/pay/merchant"', $html );
		$this->assertStringContainsString( 'Support Us', $html );
		$this->assertStringContainsString( 'stpb-theme-blue', $html );
		$this->assertStringContainsString( 'stpb-has-qr', $html );
		$this->assertStringContainsString( '<svg ', $html );
		$this->assertStringContainsString( 'width="192"', $html );
		$this->assertStringContainsString( 'Scan to pay merchant', $html );
		$this->assertStringNotContainsString( 'target="_blank"', $html );
	}

	public function test_renders_inline_qr_when_show_qr_attribute_is_true(): void {
		$shortcode = new Shortcode();
		$html      = $shortcode->handle(
			array(
				'tag'     => 'alice',
				'amount'  => '5',
				'label'   => 'Buy me a coffee',
				'show_qr' => 'true',
				'qr_size' => '220',
			)
		);

		$this->assertStringContainsString( 'stpb-qr-container', $html );
		$this->assertStringContainsString( '<svg ', $html );
		$this->assertStringContainsString( 'width="220"', $html );
		$this->assertStringContainsString( 'Scan to pay alice', $html );
	}

	public function test_escapes_xss_in_label_class_memo_and_rejects_unsafe_urls(): void {
		$shortcode = new Shortcode();

		$html = $shortcode->handle(
			array(
				'tag'    => 'alice',
				'amount' => '10',
				'label'  => '<script>alert("xss")</script>" onclick="evil()',
				'class'  => 'my-btn" onmouseover="alert(1)',
				'memo'   => '<b>hi</b>',
			)
		);

		$this->assertStringNotContainsString( '<script>', $html );
		$this->assertStringNotContainsString( 'onclick="evil()"', $html );
		$this->assertStringNotContainsString( 'onmouseover=', $html );
		$this->assertStringNotContainsString( '<b>hi</b>', $html );
		$this->assertStringContainsString( 'my-btn', $html );
		$this->assertStringContainsString( 'memo=%3Cb%3Ehi%3C%2Fb%3E', $html );

		// Malicious javascript: dashboard URL must produce empty output for visitors.
		$bad_url_html = $shortcode->handle(
			array(
				'tag'           => 'alice',
				'dashboard_url' => 'javascript:alert(1)',
			)
		);
		$this->assertSame( '', $bad_url_html );

		// Malicious tag with HTML/script injection must be rejected.
		$bad_tag_html = $shortcode->handle(
			array(
				'tag' => 'alice"><script>alert(1)</script>',
			)
		);
		$this->assertSame( '', $bad_tag_html );
	}

	public function test_missing_tag_is_silent_for_visitors_and_shows_escaped_notice_for_admins(): void {
		$shortcode = new Shortcode();

		$this->assertSame( '', $shortcode->handle( array() ) );

		// Unprivileged admin flag without edit_posts/manage_options still hides notice.
		\StpbTestState::$is_admin = true;
		$this->assertSame( '', $shortcode->handle( array() ) );

		\StpbTestState::$capabilities['manage_options'] = true;
		$admin_html                                     = $shortcode->handle( array() );

		$this->assertStringContainsString( 'stpb-notice--error', $admin_html );
		$this->assertStringContainsString( 'valid Stellar Tag is required', $admin_html );
	}

	#[RunInSeparateProcess]
	public function test_rest_error_notice_requires_editor_or_admin_capability(): void {
		if ( ! defined( 'REST_REQUEST' ) ) {
			define( 'REST_REQUEST', true );
		}

		$shortcode = new Shortcode();

		// Public unauthenticated REST requests must not leak error notices.
		$this->assertSame( '', $shortcode->handle( array() ) );

		// Authenticated editors (e.g. Gutenberg ServerSideRender) see the notice.
		\StpbTestState::$capabilities['edit_posts'] = true;
		$editor_html                                = $shortcode->handle( array() );

		$this->assertStringContainsString( 'stpb-notice--error', $editor_html );
		$this->assertStringContainsString( 'valid Stellar Tag is required', $editor_html );
	}

	public function test_gutenberg_block_shares_rendering_logic_with_shortcode(): void {
		$block = new Block();
		$html  = $block->render(
			array(
				'tag'       => 'alice',
				'amount'    => '10',
				'label'     => 'Tip me',
				'showQr'    => '1',
				'qrSize'    => 180,
				'newTab'    => '1',
				'theme'     => 'outline',
				'className' => 'custom-tip-box',
			)
		);

		$this->assertStringContainsString( 'wp-block-stellar-tags-pay-button', $html );
		$this->assertStringContainsString( 'href="https://stellar-tags.vercel.app/pay/alice?amount=10"', $html );
		$this->assertStringContainsString( 'Tip me', $html );
		$this->assertStringContainsString( 'stpb-theme-outline', $html );
		$this->assertStringContainsString( '<svg ', $html );
		// Custom block className must not be duplicated inside .stpb-pay-widget when get_block_wrapper_attributes() is active.
		$this->assertStringNotContainsString( 'custom-tip-box', $html );
	}

	public function test_gutenberg_block_inherits_global_qr_and_new_tab_defaults(): void {
		update_option(
			Options::OPTION_NAME,
			array(
				'dashboard_url' => 'https://pay.merchant.example',
				'default_tag'   => 'merchant',
				'show_qr'       => true,
				'qr_size'       => 240,
				'open_new_tab'  => false,
			)
		);

		$block = new Block();

		// Block saved with block.json defaults inherits site-wide QR, QR size, and new_tab settings.
		$inherited = $block->render(
			array(
				'tag'    => '',
				'showQr' => '',
				'qrSize' => 0,
				'newTab' => '',
			)
		);

		$this->assertStringContainsString( 'href="https://pay.merchant.example/pay/merchant"', $inherited );
		$this->assertStringContainsString( 'Pay me with Stellar Tags', $inherited );
		$this->assertStringContainsString( 'stpb-has-qr', $inherited );
		$this->assertStringContainsString( 'width="240"', $inherited );
		$this->assertStringNotContainsString( 'target="_blank"', $inherited );

		// Explicit per-block overrides take precedence over site-wide defaults.
		$overridden = $block->render(
			array(
				'tag'    => 'alice',
				'showQr' => '0',
				'qrSize' => 160,
				'newTab' => '1',
			)
		);

		$this->assertStringNotContainsString( 'stpb-has-qr', $overridden );
		$this->assertStringNotContainsString( '<svg ', $overridden );
		$this->assertStringContainsString( 'target="_blank" rel="noopener noreferrer"', $overridden );
	}
}
