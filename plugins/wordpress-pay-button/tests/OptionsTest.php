<?php
/**
 * Unit tests for Options sanitization and AdminSettings capability enforcement.
 *
 * @package StellarTags\PayButton\Tests
 */

declare(strict_types=1);

namespace StellarTags\PayButton\Tests;

use PHPUnit\Framework\TestCase;
use StellarTags\PayButton\AdminSettings;
use StellarTags\PayButton\Options;
use StellarTags\PayButton\Plugin;

final class OptionsTest extends TestCase {

	protected function setUp(): void {
		\StpbTestState::reset();
	}

	public function test_defaults_use_required_stellar_tags_dashboard_url_without_early_translations(): void {
		$defaults = Options::defaults();

		$this->assertSame( 0, \StpbTestState::$translation_calls, 'Options::defaults() must not invoke __() before init.' );
		$this->assertSame( 'https://stellar-tags.vercel.app', $defaults['dashboard_url'] );
		$this->assertSame( 'XLM', $defaults['default_asset'] );
		$this->assertSame( '', $defaults['default_label'] );
		$this->assertSame( 'dark', $defaults['default_theme'] );
		$this->assertFalse( $defaults['show_qr'] );
		$this->assertSame( 180, $defaults['qr_size'] );
		$this->assertTrue( $defaults['open_new_tab'] );

		// Activation hook must also avoid early translation calls.
		Plugin::activate();
		$this->assertSame( 0, \StpbTestState::$translation_calls, 'Plugin::activate() must not invoke __() before init.' );
		$this->assertSame( $defaults, get_option( Options::OPTION_NAME ) );

		// Localized fallback label remains translatable at render time.
		$this->assertSame( 'Pay me with Stellar Tags', Options::default_label() );
		$this->assertGreaterThan( 0, \StpbTestState::$translation_calls );
	}

	public function test_sanitizes_valid_settings_submission(): void {
		$clean = Options::sanitize(
			array(
				'dashboard_url' => 'https://checkout.example.com/',
				'default_tag'   => 'Alice*example.com',
				'default_asset' => 'native',
				'default_label' => '<b>Pay Now</b>',
				'default_theme' => 'light',
				'show_qr'       => '1',
				'qr_size'       => '999',
				'open_new_tab'  => '',
			)
		);

		$this->assertSame( 'https://checkout.example.com', $clean['dashboard_url'] );
		$this->assertSame( 'alice*example.com', $clean['default_tag'] );
		$this->assertSame( 'XLM', $clean['default_asset'] );
		$this->assertSame( 'Pay Now', $clean['default_label'] );
		$this->assertSame( 'light', $clean['default_theme'] );
		$this->assertTrue( $clean['show_qr'] );
		$this->assertSame( Options::MAX_QR_SIZE, $clean['qr_size'] );
		$this->assertFalse( $clean['open_new_tab'] );
		$this->assertSame( array(), \StpbTestState::$settings_errors );
	}

	public function test_rejects_unsafe_dashboard_url_and_records_settings_error(): void {
		$clean = Options::sanitize(
			array(
				'dashboard_url' => 'javascript:alert(1)',
				'default_tag'   => '../evil',
				'default_asset' => 'INVALID',
				'default_theme' => 'nonexistent',
			)
		);

		$this->assertSame( Options::DEFAULT_DASHBOARD_URL, $clean['dashboard_url'] );
		$this->assertSame( '', $clean['default_tag'] );
		$this->assertSame( 'XLM', $clean['default_asset'] );
		$this->assertSame( 'dark', $clean['default_theme'] );
		$this->assertCount( 3, \StpbTestState::$settings_errors );
	}

	public function test_admin_settings_page_requires_manage_options_capability(): void {
		$settings = new AdminSettings();

		ob_start();
		$settings->render_page();
		$unprivileged = (string) ob_get_clean();
		$this->assertSame( '', $unprivileged );

		\StpbTestState::$capabilities['manage_options'] = true;
		ob_start();
		$settings->render_page();
		$privileged = (string) ob_get_clean();

		$this->assertStringContainsString( 'Stellar Tags Pay Button Settings', $privileged );
		$this->assertStringContainsString( '[stellar_tags_pay tag=&quot;alice&quot; amount=&quot;10&quot; label=&quot;Tip me&quot;]', $privileged );
	}
}
