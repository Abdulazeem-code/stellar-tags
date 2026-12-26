<?php
/**
 * Uninstall handler for Stellar Tags Pay Button.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'stpb_settings' );
