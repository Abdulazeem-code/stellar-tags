<?php
/**
 * Standalone PHPUnit bootstrap with WordPress function stubs.
 *
 * @package StellarTags\PayButton\Tests
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', dirname( __DIR__ ) . '/' );
}

if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
	define( 'HOUR_IN_SECONDS', 3600 );
}

if ( ! defined( 'STPB_VERSION' ) ) {
	define( 'STPB_VERSION', '1.0.0' );
}

if ( ! defined( 'STPB_PLUGIN_FILE' ) ) {
	define( 'STPB_PLUGIN_FILE', dirname( __DIR__ ) . '/stellar-tags-pay-button.php' );
}

if ( ! defined( 'STPB_PLUGIN_DIR' ) ) {
	define( 'STPB_PLUGIN_DIR', dirname( __DIR__ ) . '/' );
}

if ( ! defined( 'STPB_PLUGIN_URL' ) ) {
	define( 'STPB_PLUGIN_URL', 'https://example.org/wp-content/plugins/stellar-tags-pay-button/' );
}

if ( ! defined( 'STPB_DEFAULT_DASHBOARD_URL' ) ) {
	define( 'STPB_DEFAULT_DASHBOARD_URL', 'https://stellar-tags.vercel.app' );
}

/**
 * Shared mutable state for WordPress function stubs during unit tests.
 */
final class StpbTestState {

	/**
	 * Simulated wp_options table.
	 *
	 * @var array<string, mixed>
	 */
	public static array $options = array();

	/**
	 * Simulated WordPress object cache.
	 *
	 * @var array<string, array<string, mixed>>
	 */
	public static array $cache = array();

	/**
	 * Registered shortcodes map.
	 *
	 * @var array<string, callable>
	 */
	public static array $shortcodes = array();

	/**
	 * Enqueued style handles.
	 *
	 * @var array<int, string>
	 */
	public static array $enqueued_styles = array();

	/**
	 * Recorded settings errors.
	 *
	 * @var array<int, array<string, string>>
	 */
	public static array $settings_errors = array();

	/**
	 * Current user capabilities.
	 *
	 * @var array<string, bool>
	 */
	public static array $capabilities = array();

	/**
	 * Simulated is_admin() flag.
	 */
	public static bool $is_admin = false;

	/**
	 * Count of translation function calls for verifying late textdomain loading.
	 */
	public static int $translation_calls = 0;

	/**
	 * Resets all simulated WordPress state between tests.
	 */
	public static function reset(): void {
		self::$options           = array();
		self::$cache             = array();
		self::$shortcodes        = array();
		self::$enqueued_styles   = array();
		self::$settings_errors   = array();
		self::$capabilities      = array();
		self::$is_admin          = false;
		self::$translation_calls = 0;
	}
}

spl_autoload_register(
	static function ( string $class_name ): void {
		$prefixes = array(
			'StellarTags\\PayButton\\' => STPB_PLUGIN_DIR . 'includes/',
			'BaconQrCode\\'            => STPB_PLUGIN_DIR . 'lib/bacon-qr-code/src/',
			'DASPRiD\\Enum\\'          => STPB_PLUGIN_DIR . 'lib/dasprid-enum/src/',
		);

		foreach ( $prefixes as $prefix => $base_dir ) {
			$len = strlen( $prefix );
			if ( strncmp( $prefix, $class_name, $len ) !== 0 ) {
				continue;
			}
			$file = $base_dir . str_replace( '\\', '/', substr( $class_name, $len ) ) . '.php';
			if ( is_readable( $file ) ) {
				require_once $file;
			}
			return;
		}
	}
);

if ( ! function_exists( '__' ) ) {
	function __( string $text, string $domain = 'default' ): string {
		unset( $domain );
		++StpbTestState::$translation_calls;
		return $text;
	}
}

if ( ! function_exists( 'esc_html__' ) ) {
	function esc_html__( string $text, string $domain = 'default' ): string {
		return esc_html( __( $text, $domain ) );
	}
}

if ( ! function_exists( 'esc_html_e' ) ) {
	function esc_html_e( string $text, string $domain = 'default' ): void {
		echo esc_html( __( $text, $domain ) );
	}
}

if ( ! function_exists( 'esc_html' ) ) {
	function esc_html( string $text ): string {
		return htmlspecialchars( $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}

if ( ! function_exists( 'esc_attr' ) ) {
	function esc_attr( string $text ): string {
		return htmlspecialchars( $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}

if ( ! function_exists( 'esc_url' ) ) {
	function esc_url( string $url ): string {
		$trimmed = trim( $url );
		if ( '' === $trimmed ) {
			return '';
		}
		if ( 1 === preg_match( '/^\s*(?:javascript|vbscript|data):/i', $trimmed ) ) {
			return '';
		}
		$cleaned = preg_replace( '/[^a-zA-Z0-9\-._~:\/?#\[\]@!$&\'()*+,;=%]/', '', $trimmed );
		return htmlspecialchars( (string) $cleaned, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}

if ( ! function_exists( 'sanitize_text_field' ) ) {
	function sanitize_text_field( string $str ): string {
		$filtered = strip_tags( $str );
		$filtered = preg_replace( '/[\r\n\t ]+/', ' ', $filtered );
		return trim( (string) $filtered );
	}
}

if ( ! function_exists( 'sanitize_key' ) ) {
	function sanitize_key( string $key ): string {
		return (string) preg_replace( '/[^a-z0-9_\-]/', '', strtolower( $key ) );
	}
}

if ( ! function_exists( 'sanitize_html_class' ) ) {
	function sanitize_html_class( string $classname, string $fallback = '' ): string {
		$sanitized = (string) preg_replace( '/[^A-Za-z0-9_-]/', '', $classname );
		return '' !== $sanitized ? $sanitized : $fallback;
	}
}

if ( ! function_exists( 'wp_parse_url' ) ) {
	function wp_parse_url( string $url, int $component = -1 ): mixed {
		return parse_url( $url, $component );
	}
}

if ( ! function_exists( 'wp_kses' ) ) {
	/**
	 * Minimal DOM-based wp_kses stub that strips disallowed elements and attributes.
	 *
	 * @param string                             $content      HTML/SVG markup.
	 * @param array<string, array<string, bool>> $allowed_html Allowed tags and attributes.
	 */
	function wp_kses( string $content, array $allowed_html ): string {
		if ( '' === trim( $content ) ) {
			return '';
		}

		$normalized_allowed = array();
		foreach ( $allowed_html as $tag => $attrs ) {
			$attr_map = array();
			foreach ( $attrs as $attr_name => $enabled ) {
				if ( $enabled ) {
					$attr_map[ strtolower( $attr_name ) ] = true;
				}
			}
			$normalized_allowed[ strtolower( $tag ) ] = $attr_map;
		}

		$dom      = new DOMDocument( '1.0', 'UTF-8' );
		$previous = libxml_use_internal_errors( true );
		$loaded   = $dom->loadXML( $content );
		libxml_clear_errors();
		libxml_use_internal_errors( $previous );

		if ( ! $loaded || null === $dom->documentElement ) {
			return '';
		}

		$sanitize_node = static function ( DOMNode $node ) use ( &$sanitize_node, $normalized_allowed ): void {
			if ( ! $node->hasChildNodes() ) {
				return;
			}

			$children = array();
			foreach ( $node->childNodes as $child ) {
				$children[] = $child;
			}

			foreach ( $children as $child ) {
				if ( XML_ELEMENT_NODE === $child->nodeType && $child instanceof DOMElement ) {
					$tag_name = strtolower( $child->tagName );
					if ( ! isset( $normalized_allowed[ $tag_name ] ) ) {
						$node->removeChild( $child );
						continue;
					}

					$allowed_attrs = $normalized_allowed[ $tag_name ];
					$to_remove     = array();
					if ( $child->hasAttributes() ) {
						foreach ( $child->attributes as $attr ) {
							$attr_name = strtolower( $attr->name );
							if ( ! isset( $allowed_attrs[ $attr_name ] ) ) {
								$to_remove[] = $attr->name;
							}
						}
					}
					foreach ( $to_remove as $attr_name ) {
						$child->removeAttribute( $attr_name );
					}

					$sanitize_node( $child );
				}
			}
		};

		$root     = $dom->documentElement;
		$root_tag = strtolower( $root->tagName );
		if ( ! isset( $normalized_allowed[ $root_tag ] ) ) {
			return '';
		}

		$root_allowed = $normalized_allowed[ $root_tag ];
		$root_remove  = array();
		if ( $root->hasAttributes() ) {
			foreach ( $root->attributes as $attr ) {
				if ( ! isset( $root_allowed[ strtolower( $attr->name ) ] ) ) {
					$root_remove[] = $attr->name;
				}
			}
		}
		foreach ( $root_remove as $attr_name ) {
			$root->removeAttribute( $attr_name );
		}

		$sanitize_node( $root );

		$output = $dom->saveXML( $root );
		return is_string( $output ) ? $output : '';
	}
}

if ( ! function_exists( 'get_option' ) ) {
	function get_option( string $option, mixed $default_value = false ): mixed {
		return array_key_exists( $option, StpbTestState::$options )
			? StpbTestState::$options[ $option ]
			: $default_value;
	}
}

if ( ! function_exists( 'update_option' ) ) {
	function update_option( string $option, mixed $value ): bool {
		StpbTestState::$options[ $option ] = $value;
		return true;
	}
}

if ( ! function_exists( 'add_option' ) ) {
	function add_option( string $option, mixed $value = '' ): bool {
		if ( array_key_exists( $option, StpbTestState::$options ) ) {
			return false;
		}
		StpbTestState::$options[ $option ] = $value;
		return true;
	}
}

if ( ! function_exists( 'delete_option' ) ) {
	function delete_option( string $option ): bool {
		unset( StpbTestState::$options[ $option ] );
		return true;
	}
}

if ( ! function_exists( 'add_settings_error' ) ) {
	function add_settings_error( string $setting, string $code, string $message, string $type = 'error' ): void {
		StpbTestState::$settings_errors[] = array(
			'setting' => $setting,
			'code'    => $code,
			'message' => $message,
			'type'    => $type,
		);
	}
}

if ( ! function_exists( 'wp_cache_get' ) ) {
	function wp_cache_get( string $key, string $group = '' ): mixed {
		return StpbTestState::$cache[ $group ][ $key ] ?? false;
	}
}

if ( ! function_exists( 'wp_cache_set' ) ) {
	function wp_cache_set( string $key, mixed $data, string $group = '', int $expire = 0 ): bool {
		unset( $expire );
		StpbTestState::$cache[ $group ][ $key ] = $data;
		return true;
	}
}

if ( ! function_exists( 'add_shortcode' ) ) {
	function add_shortcode( string $tag, callable $callback ): void {
		StpbTestState::$shortcodes[ $tag ] = $callback;
	}
}

if ( ! function_exists( 'shortcode_atts' ) ) {
	/**
	 * @param array<string, mixed> $pairs
	 * @param array<string, mixed> $atts
	 * @return array<string, mixed>
	 */
	function shortcode_atts( array $pairs, array $atts, string $shortcode = '' ): array {
		unset( $shortcode );
		$out = array();
		foreach ( $pairs as $name => $default ) {
			$out[ $name ] = array_key_exists( $name, $atts ) ? $atts[ $name ] : $default;
		}
		return $out;
	}
}

if ( ! function_exists( 'wp_enqueue_style' ) ) {
	function wp_enqueue_style( string $handle ): void {
		StpbTestState::$enqueued_styles[] = $handle;
	}
}

if ( ! function_exists( 'current_user_can' ) ) {
	function current_user_can( string $capability ): bool {
		return (bool) ( StpbTestState::$capabilities[ $capability ] ?? false );
	}
}

if ( ! function_exists( 'is_admin' ) ) {
	function is_admin(): bool {
		return StpbTestState::$is_admin;
	}
}

if ( ! function_exists( 'get_block_wrapper_attributes' ) ) {
	/**
	 * @param array<string, string> $extra_attributes
	 */
	function get_block_wrapper_attributes( array $extra_attributes = array() ): string {
		$class = isset( $extra_attributes['class'] )
			? 'wp-block-stellar-tags-pay-button ' . $extra_attributes['class']
			: 'wp-block-stellar-tags-pay-button';
		return 'class="' . esc_attr( trim( $class ) ) . '"';
	}
}

if ( ! function_exists( 'get_admin_page_title' ) ) {
	function get_admin_page_title(): string {
		return 'Stellar Tags Pay Button Settings';
	}
}

if ( ! function_exists( 'settings_fields' ) ) {
	function settings_fields( string $option_group ): void {
		echo '<input type="hidden" name="option_page" value="' . esc_attr( $option_group ) . '" />';
	}
}

if ( ! function_exists( 'do_settings_sections' ) ) {
	function do_settings_sections( string $page ): void {
		echo '<!-- sections:' . esc_html( $page ) . ' -->';
	}
}

if ( ! function_exists( 'submit_button' ) ) {
	function submit_button( ?string $text = null ): void {
		echo '<button type="submit">' . esc_html( $text ?? 'Save Changes' ) . '</button>';
	}
}

if ( ! function_exists( 'checked' ) ) {
	function checked( mixed $checked, mixed $current = true, bool $display = true ): string {
		$result = ( (string) $checked === (string) $current ) ? ' checked="checked"' : '';
		if ( $display ) {
			echo $result; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		}
		return $result;
	}
}

if ( ! function_exists( 'selected' ) ) {
	function selected( mixed $selected, mixed $current = true, bool $display = true ): string {
		$result = ( (string) $selected === (string) $current ) ? ' selected="selected"' : '';
		if ( $display ) {
			echo $result; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		}
		return $result;
	}
}
