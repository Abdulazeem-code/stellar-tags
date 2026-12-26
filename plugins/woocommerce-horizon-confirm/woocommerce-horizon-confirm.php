<?php
/**
 * Plugin Name: Stellar Horizon Order Confirm
 * Description: Confirms WooCommerce orders paid with Horizon and wc<order_id> memos.
 * Version: 0.1.0
 */

if (!defined("ABSPATH")) exit;

require_once __DIR__ . "/includes/class-horizon-client.php";
require_once __DIR__ . "/includes/class-payment-confirmation.php";

add_action("admin_init", function () {
    register_setting("stellar_horizon_confirm", "stellar_horizon_address");
    register_setting("stellar_horizon_confirm", "stellar_horizon_network");
    register_setting("stellar_horizon_confirm", "stellar_horizon_asset");
    add_settings_section("stellar_horizon_confirm_section", "Horizon payment confirmation", "__return_false", "stellar-horizon-confirm");
    foreach (
        [
            "stellar_horizon_address" => "Stellar address",
            "stellar_horizon_network" => "Network (testnet or mainnet)",
            "stellar_horizon_asset" => "Asset (XLM or CODE)",
        ] as $option => $label
    ) {
        add_settings_field($option, $label, function () use ($option) {
            echo '<input type="text" name="' . esc_attr($option) . '" value="' . esc_attr(get_option($option, "")) . '" class="regular-text">';
        }, "stellar-horizon-confirm", "stellar_horizon_confirm_section");
    }
});

add_action("admin_menu", function () {
    add_options_page("Stellar Horizon Confirm", "Horizon Confirm", "manage_options", "stellar-horizon-confirm", function () {
        echo '<div class="wrap"><h1>Stellar Horizon Confirm</h1><form method="post" action="options.php">';
        settings_fields("stellar_horizon_confirm");
        do_settings_sections("stellar-horizon-confirm");
        submit_button();
        echo "</form></div>";
    });
});

add_action("plugins_loaded", function () {
    if (!class_exists("WooCommerce")) return;
    $confirmation = new Stellar_Horizon_Payment_Confirmation(
        get_option("stellar_horizon_address", ""),
        get_option("stellar_horizon_network", "testnet"),
        get_option("stellar_horizon_cursor", "")
    );
    if (!wp_next_scheduled("stellar_horizon_confirm_orders")) {
        wp_schedule_event(time(), "every_minute", "stellar_horizon_confirm_orders");
    }
    add_action("stellar_horizon_confirm_orders", [$confirmation, "run"]);
});

add_filter("cron_schedules", function ($schedules) {
    $schedules["every_minute"] = ["interval" => 60, "display" => "Every Minute"];
    return $schedules;
});
