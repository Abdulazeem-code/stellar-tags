<?php
/**
 * Administrator settings page using the WordPress Settings API.
 *
 * @package StellarTags\PayButton
 */

declare(strict_types=1);

namespace StellarTags\PayButton;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers and renders Settings -> Stellar Tags in wp-admin.
 */
final class AdminSettings {

	/**
	 * Settings page menu slug.
	 */
	public const PAGE_SLUG = 'stellar-tags-pay-button';

	/**
	 * WordPress Settings API option group.
	 */
	public const SETTINGS_GROUP = 'stpb_settings_group';

	/**
	 * Registers admin hooks.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'add_settings_page' ) );
		add_action( 'admin_init', array( $this, 'register_settings' ) );

		if ( defined( 'STPB_PLUGIN_FILE' ) ) {
			add_filter(
				'plugin_action_links_' . plugin_basename( STPB_PLUGIN_FILE ),
				array( $this, 'add_plugin_action_link' )
			);
		}
	}

	/**
	 * Adds a Settings shortcut link on the Plugins management screen.
	 *
	 * @param array<int, string> $links Existing plugin action links.
	 * @return array<int, string>
	 */
	public function add_plugin_action_link( array $links ): array {
		$settings_url  = admin_url( 'options-general.php?page=' . self::PAGE_SLUG );
		$settings_link = '<a href="' . esc_url( $settings_url ) . '">'
			. esc_html__( 'Settings', 'stellar-tags-pay-button' )
			. '</a>';

		array_unshift( $links, $settings_link );
		return $links;
	}

	/**
	 * Registers the submenu under Settings.
	 */
	public function add_settings_page(): void {
		add_options_page(
			__( 'Stellar Tags Pay Button Settings', 'stellar-tags-pay-button' ),
			__( 'Stellar Tags', 'stellar-tags-pay-button' ),
			'manage_options',
			self::PAGE_SLUG,
			array( $this, 'render_page' )
		);
	}

	/**
	 * Registers plugin settings, sections, and fields via the Settings API.
	 */
	public function register_settings(): void {
		register_setting(
			self::SETTINGS_GROUP,
			Options::OPTION_NAME,
			array(
				'type'              => 'array',
				'sanitize_callback' => array( Options::class, 'sanitize' ),
				'default'           => Options::defaults(),
			)
		);

		add_settings_section(
			'stpb_section_general',
			__( 'Checkout Endpoint and Defaults', 'stellar-tags-pay-button' ),
			array( $this, 'render_general_section' ),
			self::PAGE_SLUG
		);

		add_settings_field(
			'stpb_dashboard_url',
			__( 'Payment Dashboard URL', 'stellar-tags-pay-button' ),
			array( $this, 'render_dashboard_url_field' ),
			self::PAGE_SLUG,
			'stpb_section_general',
			array( 'label_for' => 'stpb_dashboard_url' )
		);

		add_settings_field(
			'stpb_default_tag',
			__( 'Default Stellar Tag', 'stellar-tags-pay-button' ),
			array( $this, 'render_default_tag_field' ),
			self::PAGE_SLUG,
			'stpb_section_general',
			array( 'label_for' => 'stpb_default_tag' )
		);

		add_settings_field(
			'stpb_default_asset',
			__( 'Default Asset', 'stellar-tags-pay-button' ),
			array( $this, 'render_default_asset_field' ),
			self::PAGE_SLUG,
			'stpb_section_general',
			array( 'label_for' => 'stpb_default_asset' )
		);

		add_settings_section(
			'stpb_section_display',
			__( 'Button and QR Code Appearance', 'stellar-tags-pay-button' ),
			array( $this, 'render_display_section' ),
			self::PAGE_SLUG
		);

		add_settings_field(
			'stpb_default_label',
			__( 'Default Button Label', 'stellar-tags-pay-button' ),
			array( $this, 'render_default_label_field' ),
			self::PAGE_SLUG,
			'stpb_section_display',
			array( 'label_for' => 'stpb_default_label' )
		);

		add_settings_field(
			'stpb_default_theme',
			__( 'Default Theme', 'stellar-tags-pay-button' ),
			array( $this, 'render_default_theme_field' ),
			self::PAGE_SLUG,
			'stpb_section_display',
			array( 'label_for' => 'stpb_default_theme' )
		);

		add_settings_field(
			'stpb_show_qr',
			__( 'Show QR Code by Default', 'stellar-tags-pay-button' ),
			array( $this, 'render_show_qr_field' ),
			self::PAGE_SLUG,
			'stpb_section_display',
			array( 'label_for' => 'stpb_show_qr' )
		);

		add_settings_field(
			'stpb_qr_size',
			__( 'Default QR Code Size (px)', 'stellar-tags-pay-button' ),
			array( $this, 'render_qr_size_field' ),
			self::PAGE_SLUG,
			'stpb_section_display',
			array( 'label_for' => 'stpb_qr_size' )
		);

		add_settings_field(
			'stpb_open_new_tab',
			__( 'Open Checkout in New Tab', 'stellar-tags-pay-button' ),
			array( $this, 'render_open_new_tab_field' ),
			self::PAGE_SLUG,
			'stpb_section_display',
			array( 'label_for' => 'stpb_open_new_tab' )
		);
	}

	/**
	 * Renders the general section description.
	 */
	public function render_general_section(): void {
		echo '<p>' . esc_html__( 'Configure the Stellar Tags checkout dashboard URL and optional site-wide defaults. Individual blocks and shortcodes can override these values.', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the display section description.
	 */
	public function render_display_section(): void {
		echo '<p>' . esc_html__( 'Customize the default appearance of payment buttons and locally generated SVG QR codes.', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the dashboard_url input field.
	 */
	public function render_dashboard_url_field(): void {
		$value = (string) Options::get( 'dashboard_url' );
		printf(
			'<input type="url" id="stpb_dashboard_url" name="%1$s[dashboard_url]" value="%2$s" class="regular-text" placeholder="%3$s" required />',
			esc_attr( Options::OPTION_NAME ),
			esc_attr( $value ),
			esc_attr( Options::DEFAULT_DASHBOARD_URL )
		);
		echo '<p class="description">' . esc_html__( 'Base HTTPS URL of your Stellar Tags payment dashboard (default: https://stellar-tags.vercel.app). Payment links resolve to <url>/pay/<tag>.', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the default_tag input field.
	 */
	public function render_default_tag_field(): void {
		$value = (string) Options::get( 'default_tag' );
		printf(
			'<input type="text" id="stpb_default_tag" name="%1$s[default_tag]" value="%2$s" class="regular-text" placeholder="alice" />',
			esc_attr( Options::OPTION_NAME ),
			esc_attr( $value )
		);
		echo '<p class="description">' . esc_html__( 'Optional default Stellar Tag used when a shortcode or block does not specify a tag.', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the default_asset input field.
	 */
	public function render_default_asset_field(): void {
		$value = (string) Options::get( 'default_asset' );
		printf(
			'<input type="text" id="stpb_default_asset" name="%1$s[default_asset]" value="%2$s" class="regular-text" placeholder="XLM" />',
			esc_attr( Options::OPTION_NAME ),
			esc_attr( $value )
		);
		echo '<p class="description">' . esc_html__( 'Use XLM for native Lumens, or CODE:ISSUER (with a 56-character Stellar G... public key) for issued assets.', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the default_label input field.
	 */
	public function render_default_label_field(): void {
		$value = (string) Options::get( 'default_label' );
		printf(
			'<input type="text" id="stpb_default_label" name="%1$s[default_label]" value="%2$s" class="regular-text" placeholder="%3$s" />',
			esc_attr( Options::OPTION_NAME ),
			esc_attr( $value ),
			esc_attr( Options::default_label() )
		);
		echo '<p class="description">' . esc_html__( 'Leave blank to use the localized default ("Pay me with Stellar Tags").', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the default_theme select field.
	 */
	public function render_default_theme_field(): void {
		$current = (string) Options::get( 'default_theme' );
		$choices = array(
			'dark'    => __( 'Dark', 'stellar-tags-pay-button' ),
			'blue'    => __( 'Blue', 'stellar-tags-pay-button' ),
			'light'   => __( 'Light', 'stellar-tags-pay-button' ),
			'outline' => __( 'Outline', 'stellar-tags-pay-button' ),
		);

		printf(
			'<select id="stpb_default_theme" name="%s[default_theme]">',
			esc_attr( Options::OPTION_NAME )
		);
		foreach ( $choices as $key => $label ) {
			printf(
				'<option value="%1$s"%2$s>%3$s</option>',
				esc_attr( $key ),
				selected( $current, $key, false ),
				esc_html( $label )
			);
		}
		echo '</select>';
	}

	/**
	 * Renders the show_qr checkbox field.
	 */
	public function render_show_qr_field(): void {
		$checked = (bool) Options::get( 'show_qr' );
		printf(
			'<label for="stpb_show_qr"><input type="checkbox" id="stpb_show_qr" name="%1$s[show_qr]" value="1"%2$s /> %3$s</label>',
			esc_attr( Options::OPTION_NAME ),
			checked( $checked, true, false ),
			esc_html__( 'Render a server-generated SVG QR code alongside payment buttons.', 'stellar-tags-pay-button' )
		);
	}

	/**
	 * Renders the qr_size numeric field.
	 */
	public function render_qr_size_field(): void {
		$value = (int) Options::get( 'qr_size' );
		printf(
			'<input type="number" id="stpb_qr_size" name="%1$s[qr_size]" value="%2$d" min="%3$d" max="%4$d" step="8" class="small-text" />',
			esc_attr( Options::OPTION_NAME ),
			(int) $value,
			(int) Options::MIN_QR_SIZE,
			(int) Options::MAX_QR_SIZE
		);
		echo '<p class="description">' . esc_html__( 'Width and height in pixels (between 128 and 512).', 'stellar-tags-pay-button' ) . '</p>';
	}

	/**
	 * Renders the open_new_tab checkbox field.
	 */
	public function render_open_new_tab_field(): void {
		$checked = (bool) Options::get( 'open_new_tab' );
		printf(
			'<label for="stpb_open_new_tab"><input type="checkbox" id="stpb_open_new_tab" name="%1$s[open_new_tab]" value="1"%2$s /> %3$s</label>',
			esc_attr( Options::OPTION_NAME ),
			checked( $checked, true, false ),
			esc_html__( 'Open Stellar Tags checkout links in a new browser tab with rel="noopener noreferrer".', 'stellar-tags-pay-button' )
		);
	}

	/**
	 * Renders the full settings page.
	 */
	public function render_page(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$example_tag = (string) Options::get( 'default_tag' );
		if ( '' === $example_tag ) {
			$example_tag = 'alice';
		}

		$example_shortcode = sprintf(
			'[stellar_tags_pay tag="%s" amount="10" label="Tip me"]',
			$example_tag
		);
		?>
		<div class="wrap">
			<h1><?php echo esc_html( get_admin_page_title() ); ?></h1>
			<form action="options.php" method="post">
				<?php
				settings_fields( self::SETTINGS_GROUP );
				do_settings_sections( self::PAGE_SLUG );
				submit_button( __( 'Save Settings', 'stellar-tags-pay-button' ) );
				?>
			</form>

			<hr />
			<h2><?php esc_html_e( 'Shortcode Usage', 'stellar-tags-pay-button' ); ?></h2>
			<p><?php esc_html_e( 'Paste the shortcode below into any post, page, or widget, or insert the "Stellar Tags Pay Button" block in the Block Editor:', 'stellar-tags-pay-button' ); ?></p>
			<p><code><?php echo esc_html( $example_shortcode ); ?></code></p>
			<p><?php esc_html_e( 'To include a locally generated QR code:', 'stellar-tags-pay-button' ); ?></p>
			<p><code><?php echo esc_html( '[stellar_tags_pay tag="' . $example_tag . '" amount="10" label="Tip me" show_qr="true"]' ); ?></code></p>
		</div>
		<?php
	}
}
