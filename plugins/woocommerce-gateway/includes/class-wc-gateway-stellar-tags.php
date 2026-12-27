<?php
/**
 * Stellar Tags WooCommerce payment gateway.
 *
 * @package StellarTagsWooCommerce
 */

defined( 'ABSPATH' ) || exit;

final class WC_Gateway_Stellar_Tags extends WC_Payment_Gateway {
	const ORDER_URI_META = '_stellar_tags_payment_uri';

	/**
	 * Configure the gateway and its settings.
	 */
	public function __construct() {
		$this->id                 = 'stellar_tags';
		$this->method_title       = __( 'Stellar Tags', 'stellar-tags-woocommerce' );
		$this->method_description = __( 'Accept Stellar payments through a Stellar name tag.', 'stellar-tags-woocommerce' );
		$this->has_fields         = false;
		$this->supports           = array( 'products' );

		$this->init_form_fields();
		$this->init_settings();

		$this->title       = $this->get_option( 'title' );
		$this->description = $this->get_option( 'description' );
		$this->enabled     = $this->get_option( 'enabled' );

		add_action( 'woocommerce_update_options_payment_' . $this->id, array( $this, 'process_admin_options' ) );
		add_action( 'woocommerce_thankyou_' . $this->id, array( $this, 'thankyou_page' ) );
	}

	/**
	 * Define settings shown in WooCommerce.
	 */
	public function init_form_fields() {
		$this->form_fields = array(
			'enabled'      => array(
				'title'   => __( 'Enable/Disable', 'stellar-tags-woocommerce' ),
				'type'    => 'checkbox',
				'label'   => __( 'Enable Stellar Tags payments', 'stellar-tags-woocommerce' ),
				'default' => 'no',
			),
			'title'        => array(
				'title'       => __( 'Title', 'stellar-tags-woocommerce' ),
				'type'        => 'text',
				'default'     => __( 'Stellar Tags', 'stellar-tags-woocommerce' ),
				'desc_tip'    => true,
				'description' => __( 'Shown to customers during checkout.', 'stellar-tags-woocommerce' ),
			),
			'description'  => array(
				'title'       => __( 'Description', 'stellar-tags-woocommerce' ),
				'type'        => 'textarea',
				'default'     => __( 'Pay with Stellar using your wallet.', 'stellar-tags-woocommerce' ),
				'description' => __( 'Shown to customers during checkout.', 'stellar-tags-woocommerce' ),
			),
			'stellar_tag'  => array(
				'title'       => __( 'Store Stellar tag', 'stellar-tags-woocommerce' ),
				'type'        => 'text',
				'description' => __( 'Enter the full name tag, for example store*stellar-tags.onrender.com.', 'stellar-tags-woocommerce' ),
				'desc_tip'    => true,
			),
			'asset_code'   => array(
				'title'       => __( 'Accepted asset code', 'stellar-tags-woocommerce' ),
				'type'        => 'text',
				'default'     => 'XLM',
				'description' => __( 'Use XLM for the native asset or enter a Stellar asset code.', 'stellar-tags-woocommerce' ),
			),
			'asset_issuer' => array(
				'title'       => __( 'Asset issuer', 'stellar-tags-woocommerce' ),
				'type'        => 'text',
				'description' => __( 'Required when the accepted asset is not XLM.', 'stellar-tags-woocommerce' ),
			),
			'network'      => array(
				'title'       => __( 'Network', 'stellar-tags-woocommerce' ),
				'type'        => 'select',
				'default'     => 'testnet',
				'options'     => array(
					'testnet' => __( 'Testnet', 'stellar-tags-woocommerce' ),
					'public'  => __( 'Public network', 'stellar-tags-woocommerce' ),
				),
			),
		);
	}

	/**
	 * Validate settings before saving.
	 *
	 * @param string $key Setting key.
	 * @param string $value Submitted setting.
	 * @return string
	 */
	public function validate_text_field( $key, $value ) {
		$value = parent::validate_text_field( $key, $value );
		if ( 'stellar_tag' === $key && '' !== $value && ! preg_match( '/^[A-Za-z0-9._-]+\*[A-Za-z0-9.-]+$/', $value ) ) {
			$this->add_error( __( 'Enter a full Stellar tag in name*domain format.', 'stellar-tags-woocommerce' ) );
		}
		if ( 'asset_code' === $key && '' !== $value && ! preg_match( '/^[A-Za-z0-9]{1,12}$/', $value ) ) {
			$this->add_error( __( 'Asset codes must contain 1 to 12 letters or numbers.', 'stellar-tags-woocommerce' ) );
		}
		if ( 'asset_issuer' === $key && '' !== $value && ! preg_match( '/^G[A-Z2-7]{55}$/', $value ) ) {
			$this->add_error( __( 'Enter a valid Stellar G... public key for the asset issuer.', 'stellar-tags-woocommerce' ) );
		}
		return $value;
	}

	/**
	 * Validate and sanitize the network setting.
	 *
	 * @param string $key Setting key.
	 * @param string $value Submitted setting.
	 * @return string
	 */
	public function validate_select_field( $key, $value ) {
		if ( 'network' === $key && ! in_array( $value, array( 'testnet', 'public' ), true ) ) {
			$this->add_error( __( 'Select a supported Stellar network.', 'stellar-tags-woocommerce' ) );
			return 'testnet';
		}
		return parent::validate_select_field( $key, $value );
	}

	/**
	 * Keep orders on hold while payment confirmation is handled separately.
	 *
	 * @param int $order_id WooCommerce order ID.
	 * @return array
	 */
	public function process_payment( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order ) {
			wc_add_notice( __( 'Unable to load this order for Stellar payment.', 'stellar-tags-woocommerce' ), 'error' );
			return array( 'result' => 'failure' );
		}

		try {
			$tag         = trim( (string) $this->get_option( 'stellar_tag' ) );
			$destination = $this->resolve_tag( $tag );
			$asset_code  = strtoupper( trim( (string) $this->get_option( 'asset_code', 'XLM' ) ) );
			$issuer      = trim( (string) $this->get_option( 'asset_issuer' ) );
			$network     = $this->get_option( 'network', 'testnet' );
			$amount      = Stellar_Tags_Payment_URI::format_amount( $order->get_total() );
			$memo        = Stellar_Tags_Payment_URI::order_memo( $order->get_id() );

			if ( 'XLM' !== $asset_code && '' === $issuer ) {
				throw new RuntimeException( __( 'Configure a valid issuer for the selected Stellar asset.', 'stellar-tags-woocommerce' ) );
			}

			$uri = Stellar_Tags_Payment_URI::build_uri(
				$destination,
				$amount,
				$asset_code,
				$issuer,
				$memo,
				$network
			);
			$asset_label = 'XLM' === $asset_code ? 'XLM' : $asset_code . ' (' . $issuer . ')';

			$order->update_meta_data( self::ORDER_URI_META, $uri );
			$order->add_order_note(
				sprintf(
					/* translators: 1: payment amount, 2: asset code, 3: order memo. */
					__( 'Expected Stellar payment: %1$s %2$s; memo: %3$s.', 'stellar-tags-woocommerce' ),
					$amount,
					$asset_label,
					$memo
				)
			);
			$order->update_status( 'on-hold', __( 'Awaiting Stellar payment confirmation.', 'stellar-tags-woocommerce' ) );

			if ( WC()->cart ) {
				WC()->cart->empty_cart();
			}

			return array(
				'result'   => 'success',
				'redirect' => $this->get_return_url( $order ),
			);
		} catch ( Throwable $error ) {
			wc_get_logger()->error(
				'Stellar Tags payment setup failed: ' . $error->getMessage(),
				array( 'source' => 'stellar-tags-woocommerce', 'order_id' => $order->get_id() )
			);
			wc_add_notice( __( 'Stellar payment details could not be created. Please contact the store.', 'stellar-tags-woocommerce' ), 'error' );
			return array( 'result' => 'failure' );
		}
	}

	/**
	 * Resolve a configured name tag using SEP-0002 federation discovery.
	 *
	 * @param string $tag Full Stellar name tag.
	 * @return string
	 */
	private function resolve_tag( $tag ) {
		if ( ! preg_match( '/^[A-Za-z0-9._-]+\*([A-Za-z0-9.-]+)$/', $tag, $matches ) ) {
			throw new RuntimeException( 'Configure the store tag in name*domain format.' );
		}

		$domain       = strtolower( $matches[1] );
		$stellar_toml = $this->safe_get( 'https://' . $domain . '/.well-known/stellar.toml' );
		if ( ! preg_match( '/^FEDERATION_SERVER\s*=\s*"([^"]+)"/mi', $stellar_toml, $server_match ) ) {
			throw new RuntimeException( 'The tag domain does not publish FEDERATION_SERVER in stellar.toml.' );
		}

		$federation_url = esc_url_raw( trim( $server_match[1] ) );
		$parsed_url     = wp_parse_url( $federation_url );
		if ( ! is_array( $parsed_url ) || 'https' !== strtolower( $parsed_url['scheme'] ?? '' ) || empty( $parsed_url['host'] ) ) {
			throw new RuntimeException( 'The discovered federation server must use HTTPS.' );
		}

		$lookup_url = add_query_arg(
			array(
				'q'    => $tag,
				'type' => 'name',
			),
			$federation_url
		);
		$response  = wp_safe_remote_get(
			$lookup_url,
			array(
				'timeout'             => 10,
				'redirection'         => 2,
				'limit_response_size' => 65536,
				'headers'             => array( 'Accept' => 'application/json' ),
			)
		);
		if ( is_wp_error( $response ) ) {
			throw new RuntimeException( $response->get_error_message() );
		}
		if ( 200 !== wp_remote_retrieve_response_code( $response ) ) {
			throw new RuntimeException( 'The federation lookup did not return a successful response.' );
		}

		$record = json_decode( wp_remote_retrieve_body( $response ), true );
		if ( ! is_array( $record ) || empty( $record['account_id'] ) || ! is_string( $record['account_id'] ) ) {
			throw new RuntimeException( 'The configured Stellar tag did not resolve to an account.' );
		}
		return (string) $record['account_id'];
	}

	/**
	 * Fetch an HTTPS resource through WordPress's safe HTTP API.
	 *
	 * @param string $url URL to fetch.
	 * @return string
	 */
	private function safe_get( $url ) {
		$response = wp_safe_remote_get(
			$url,
			array(
				'timeout'             => 10,
				'redirection'         => 2,
				'limit_response_size' => 65536,
			)
		);
		if ( is_wp_error( $response ) ) {
			throw new RuntimeException( $response->get_error_message() );
		}
		if ( 200 !== wp_remote_retrieve_response_code( $response ) ) {
			throw new RuntimeException( 'The Stellar domain did not return its stellar.toml file.' );
		}
		return (string) wp_remote_retrieve_body( $response );
	}

	/**
	 * Render the payment URI and QR code on the order confirmation page.
	 *
	 * @param int $order_id WooCommerce order ID.
	 */
	public function thankyou_page( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order ) {
			return;
		}
		$uri = $order->get_meta( self::ORDER_URI_META );
		if ( ! is_string( $uri ) || '' === $uri ) {
			return;
		}

		wp_enqueue_script(
			'stellar-tags-qrcode',
			plugins_url( 'assets/js/qrcode.min.js', dirname( __DIR__ ) . '/stellar-tags-woocommerce.php' ),
			array(),
			'1.0.0',
			true
		);
		wp_add_inline_script(
			'stellar-tags-qrcode',
			'window.addEventListener("load",function(){var node=document.getElementById("stellar-tags-payment-qr");if(node&&window.QRCode){new QRCode(node,{text:node.getAttribute("data-payment-uri"),width:220,height:220});}});'
		);
		?>
		<section class="woocommerce-order-details stellar-tags-payment-details">
			<h2><?php esc_html_e( 'Complete your Stellar payment', 'stellar-tags-woocommerce' ); ?></h2>
			<p><?php esc_html_e( 'Scan this QR code with a Stellar wallet, or open the payment link. Your order will remain on hold until payment is confirmed.', 'stellar-tags-woocommerce' ); ?></p>
			<div id="stellar-tags-payment-qr" data-payment-uri="<?php echo esc_attr( $uri ); ?>" aria-label="<?php esc_attr_e( 'Stellar payment QR code', 'stellar-tags-woocommerce' ); ?>"></div>
			<p><a href="<?php echo esc_url( $uri, array( 'web+stellar' ) ); ?>"><?php esc_html_e( 'Open Stellar payment link', 'stellar-tags-woocommerce' ); ?></a></p>
		</section>
		<?php
	}
}
