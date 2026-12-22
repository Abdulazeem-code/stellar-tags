<?php
/**
 * Main plugin coordinator.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Coordinates plugin initialization and component wiring.
 */
final class Plugin {

	/**
	 * Singleton instance.
	 *
	 * @var self|null
	 */
	private static ?self $instance = null;

	/**
	 * Tracks whether hooks have already been registered.
	 *
	 * @var bool
	 */
	private bool $initialized = false;

	/**
	 * Returns the singleton plugin instance.
	 */
	public static function instance(): self {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}

		return self::$instance;
	}

	/**
	 * Runs on plugin activation to seed default settings without overwriting existing values.
	 */
	public static function activate(): void {
		if ( false === get_option( Options::OPTION_NAME, false ) ) {
			add_option( Options::OPTION_NAME, Options::defaults() );
		}
	}

	/**
	 * Wires WordPress hooks for active plugin components.
	 */
	public function init(): void {
		if ( $this->initialized ) {
			return;
		}
		$this->initialized = true;

		add_action( 'wp_enqueue_scripts', array( $this, 'register_assets' ) );
		add_action( 'enqueue_block_editor_assets', array( $this, 'register_assets' ) );

		if ( class_exists( Shortcode::class ) ) {
			( new Shortcode() )->register();
		}

		if ( class_exists( Block::class ) ) {
			( new Block() )->register();
		}

		if ( is_admin() && class_exists( AdminSettings::class ) ) {
			( new AdminSettings() )->register();
		}
	}

	/**
	 * Registers shared frontend styles so shortcode and block can enqueue them on demand.
	 */
	public function register_assets(): void {
		if ( ! wp_style_is( 'stpb-pay-button', 'registered' ) ) {
			wp_register_style(
				'stpb-pay-button',
				STPB_PLUGIN_URL . 'blocks/pay-button/style.css',
				array(),
				STPB_VERSION
			);
		}
	}
}
