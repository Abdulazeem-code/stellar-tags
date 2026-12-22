<?php
/**
 * Plugin Name:       Stellar Tags Pay Button
 * Plugin URI:        https://github.com/Abdulazeem-code/stellar-tags
 * Description:       Add "Pay me with Stellar Tags" payment buttons and locally generated QR codes via Gutenberg block or shortcode.
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      8.1
 * Author:            Stellar Tags Contributors
 * Author URI:        https://github.com/Abdulazeem-code/stellar-tags
 * License:           GPL-3.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-3.0.html
 * Text Domain:       stellar-tags-pay-button
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'STPB_VERSION', '1.0.0' );
define( 'STPB_PLUGIN_FILE', __FILE__ );
define( 'STPB_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'STPB_PLUGIN_URL', plugin_dir_url( __FILE__ ) );
define( 'STPB_DEFAULT_DASHBOARD_URL', 'https://stellar-tags.vercel.app' );

/**
 * Registers PSR-4 autoloaders for plugin classes and bundled libraries.
 */
spl_autoload_register(
	static function ( string $class_name ): void {
		$prefixes = array(
			'StellarTags\\PayButton\\' => STPB_PLUGIN_DIR . 'includes/',
			'BaconQrCode\\'            => STPB_PLUGIN_DIR . 'lib/bacon-qr-code/src/',
			'DASPRiD\\Enum\\'          => STPB_PLUGIN_DIR . 'lib/dasprid-enum/src/',
		);

		foreach ( $prefixes as $prefix => $base_dir ) {
			$prefix_length = strlen( $prefix );
			if ( strncmp( $prefix, $class_name, $prefix_length ) !== 0 ) {
				continue;
			}

			$relative_class = substr( $class_name, $prefix_length );
			$file           = $base_dir . str_replace( '\\', '/', $relative_class ) . '.php';

			if ( is_readable( $file ) ) {
				require_once $file;
			}
			return;
		}
	}
);

if ( is_readable( STPB_PLUGIN_DIR . 'vendor/autoload.php' ) ) {
	require_once STPB_PLUGIN_DIR . 'vendor/autoload.php';
}

register_activation_hook(
	STPB_PLUGIN_FILE,
	array( \StellarTags\PayButton\Plugin::class, 'activate' )
);

add_action(
	'plugins_loaded',
	static function (): void {
		\StellarTags\PayButton\Plugin::instance()->init();
	}
);
