<?php
/**
 * Shared HTML renderer for the shortcode and Gutenberg block.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Renders the "Pay me with Stellar Tags" button and optional QR code.
 */
final class Renderer {

	/**
	 * Renders the button and optional server-side QR code markup.
	 *
	 * @param array<string, mixed> $atts Raw shortcode or block attributes.
	 * @return string Safe, escaped HTML string.
	 */
	public static function render( array $atts ): string {
		$options = Options::get_all();

		$dashboard_url = '';
		if ( isset( $atts['dashboard_url'] ) && is_scalar( $atts['dashboard_url'] ) && '' !== trim( (string) $atts['dashboard_url'] ) ) {
			$dashboard_url = (string) $atts['dashboard_url'];
		} elseif ( isset( $atts['base_url'] ) && is_scalar( $atts['base_url'] ) && '' !== trim( (string) $atts['base_url'] ) ) {
			$dashboard_url = (string) $atts['base_url'];
		} else {
			$dashboard_url = (string) $options['dashboard_url'];
		}

		$tag = isset( $atts['tag'] ) && is_scalar( $atts['tag'] ) && '' !== trim( (string) $atts['tag'] )
			? (string) $atts['tag']
			: (string) $options['default_tag'];

		$amount = isset( $atts['amount'] ) && is_scalar( $atts['amount'] )
			? trim( (string) $atts['amount'] )
			: '';

		$asset = isset( $atts['asset'] ) && is_scalar( $atts['asset'] ) && '' !== trim( (string) $atts['asset'] )
			? (string) $atts['asset']
			: (string) $options['default_asset'];

		$memo      = isset( $atts['memo'] ) && is_scalar( $atts['memo'] ) ? (string) $atts['memo'] : '';
		$memo_type = isset( $atts['memo_type'] ) && is_scalar( $atts['memo_type'] ) ? (string) $atts['memo_type'] : '';
		if ( '' === $memo_type && isset( $atts['memoType'] ) && is_scalar( $atts['memoType'] ) ) {
			$memo_type = (string) $atts['memoType'];
		}

		$request_id = isset( $atts['request_id'] ) && is_scalar( $atts['request_id'] ) ? (string) $atts['request_id'] : '';
		if ( '' === $request_id && isset( $atts['requestId'] ) && is_scalar( $atts['requestId'] ) ) {
			$request_id = (string) $atts['requestId'];
		}

		$raw_label = isset( $atts['label'] ) && is_scalar( $atts['label'] ) && '' !== trim( (string) $atts['label'] )
			? sanitize_text_field( (string) $atts['label'] )
			: (string) $options['default_label'];
		$label     = '' !== $raw_label ? $raw_label : Options::default_label();

		$raw_theme = isset( $atts['theme'] ) && is_scalar( $atts['theme'] ) && '' !== trim( (string) $atts['theme'] )
			? sanitize_key( (string) $atts['theme'] )
			: (string) $options['default_theme'];
		$theme     = in_array( $raw_theme, Options::ALLOWED_THEMES, true ) ? $raw_theme : 'dark';

		$show_qr = array_key_exists( 'show_qr', $atts ) && '' !== $atts['show_qr'] && null !== $atts['show_qr']
			? Options::to_bool( $atts['show_qr'] )
			: (bool) $options['show_qr'];

		$raw_qr_size = isset( $atts['qr_size'] ) && is_scalar( $atts['qr_size'] ) && '' !== trim( (string) $atts['qr_size'] )
			? (int) $atts['qr_size']
			: (int) $options['qr_size'];
		$qr_size     = max( Options::MIN_QR_SIZE, min( Options::MAX_QR_SIZE, $raw_qr_size ) );

		$open_new_tab = array_key_exists( 'new_tab', $atts ) && '' !== $atts['new_tab'] && null !== $atts['new_tab']
			? Options::to_bool( $atts['new_tab'] )
			: (bool) $options['open_new_tab'];

		$extra_classes = self::sanitize_class_list(
			isset( $atts['class'] ) && is_scalar( $atts['class'] ) ? (string) $atts['class'] : ''
		);
		if ( isset( $atts['className'] ) && is_scalar( $atts['className'] ) ) {
			$extra_classes = array_merge( $extra_classes, self::sanitize_class_list( (string) $atts['className'] ) );
		}

		self::enqueue_style();

		$built = UrlBuilder::build(
			array(
				'base_url'   => $dashboard_url,
				'tag'        => $tag,
				'amount'     => $amount,
				'asset'      => $asset,
				'memo'       => $memo,
				'memo_type'  => $memo_type,
				'request_id' => $request_id,
			)
		);

		if ( null === $built['url'] ) {
			return self::render_error_notice( (string) $built['error'] );
		}

		$payment_url = $built['url'];
		$normalized  = $built['normalized'];
		$asset_code  = explode( ':', $normalized['asset'], 2 )[0];

		$wrapper_classes = array_merge(
			array(
				'stpb-pay-widget',
				'stpb-theme-' . $theme,
			),
			$show_qr ? array( 'stpb-has-qr' ) : array(),
			$extra_classes
		);

		$aria_label = self::build_aria_label( $label, $normalized['tag'], $normalized['amount'], $asset_code );

		$link_attrs = sprintf(
			'class="stpb-pay-button" href="%s" aria-label="%s"',
			esc_url( $payment_url ),
			esc_attr( $aria_label )
		);

		if ( $open_new_tab ) {
			$link_attrs .= ' target="_blank" rel="noopener noreferrer"';
		}

		$html  = '<div class="' . esc_attr( implode( ' ', array_unique( $wrapper_classes ) ) ) . '">';
		$html .= '<a ' . $link_attrs . '>';
		$html .= '<span class="stpb-pay-button__label">' . esc_html( $label ) . '</span>';

		if ( '' !== $normalized['amount'] ) {
			$html .= '<span class="stpb-pay-button__amount">'
				. esc_html( $normalized['amount'] . ' ' . $asset_code )
				. '</span>';
		}

		$html .= '</a>';

		if ( $show_qr && class_exists( QrGenerator::class ) ) {
			$qr_svg = QrGenerator::generate_svg( $payment_url, $qr_size );
			if ( '' !== $qr_svg ) {
				/* translators: %s: Stellar Tag recipient name */
				$qr_caption = sprintf( __( 'Scan to pay %s', 'stellar-tags-pay-button' ), $normalized['tag'] );
				$html      .= '<div class="stpb-qr-container">';
				$html      .= '<div class="stpb-qr-code" style="width:' . esc_attr( (string) $qr_size ) . 'px;height:' . esc_attr( (string) $qr_size ) . 'px;">';
				$html      .= wp_kses( $qr_svg, QrGenerator::allowed_svg_html() );
				$html      .= '</div>';
				$html      .= '<p class="stpb-qr-caption">' . esc_html( $qr_caption ) . '</p>';
				$html      .= '</div>';
			}
		}

		$html .= '</div>';

		return $html;
	}

	/**
	 * Builds an accessible aria-label describing the payment action.
	 */
	private static function build_aria_label( string $label, string $tag, string $amount, string $asset_code ): string {
		if ( '' !== $amount ) {
			/* translators: 1: button label, 2: payment amount, 3: asset code, 4: recipient Stellar Tag */
			return sprintf( __( '%1$s (%2$s %3$s to %4$s)', 'stellar-tags-pay-button' ), $label, $amount, $asset_code, $tag );
		}

		/* translators: 1: button label, 2: recipient Stellar Tag */
		return sprintf( __( '%1$s (%2$s)', 'stellar-tags-pay-button' ), $label, $tag );
	}

	/**
	 * Renders a notice only for authorized administrators or authenticated editors.
	 */
	private static function render_error_notice( string $message ): string {
		$can_manage = function_exists( 'current_user_can' ) && current_user_can( 'manage_options' );
		$can_edit   = function_exists( 'current_user_can' ) && current_user_can( 'edit_posts' );
		$is_rest    = defined( 'REST_REQUEST' ) && REST_REQUEST;
		$is_admin   = function_exists( 'is_admin' ) && is_admin();

		$is_authorized_context = $can_manage || ( ( $is_rest || $is_admin ) && $can_edit );

		if ( ! $is_authorized_context ) {
			return '';
		}

		return '<div class="stpb-notice stpb-notice--error" role="alert">'
			. esc_html( $message )
			. '</div>';
	}

	/**
	 * Sanitizes a space-separated list of HTML classes.
	 *
	 * @param string $class_string Raw class string.
	 * @return array<int, string>
	 */
	private static function sanitize_class_list( string $class_string ): array {
		$trimmed = trim( $class_string );
		if ( '' === $trimmed ) {
			return array();
		}

		$tokens    = preg_split( '/\s+/', $trimmed );
		$sanitized = array();
		if ( is_array( $tokens ) ) {
			foreach ( $tokens as $token ) {
				$clean = sanitize_html_class( $token );
				if ( '' !== $clean ) {
					$sanitized[] = $clean;
				}
			}
		}

		return $sanitized;
	}

	/**
	 * Enqueues the plugin stylesheet if WordPress style APIs are available.
	 */
	private static function enqueue_style(): void {
		if ( function_exists( 'wp_enqueue_style' ) ) {
			wp_enqueue_style( 'stpb-pay-button' );
		}
	}
}
