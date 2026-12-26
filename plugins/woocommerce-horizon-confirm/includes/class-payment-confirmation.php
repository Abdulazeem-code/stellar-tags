<?php
class Stellar_Horizon_Payment_Confirmation {
    private Stellar_Horizon_Client $client;
    private string $address;
    public function __construct(string $address, string $network = "testnet", string $cursor = "") {
        $this->address = $address;
        $this->client = new Stellar_Horizon_Client($network);
    }
    public function run(): void {
        if ($this->address === "" || !function_exists("wc_get_order")) return;
        $cursor = get_option("stellar_horizon_cursor", "");
        foreach ($this->client->payments($this->address, $cursor) as $payment) {
            if (($payment["type"] ?? "") !== "payment") continue;
            $hash = $payment["transaction_hash"] ?? "";
            if ($hash === "" || get_option("stellar_horizon_processed_" . $hash)) continue;
            $memo = $payment["memo"] ?? "";
            if (!preg_match("/^wc([1-9][0-9]*)$/", $memo, $matches)) continue;
            $order = wc_get_order((int) $matches[1]);
            if (!$order || $order->get_status() !== "on-hold") continue;
            $assetCode = $payment["asset_type"] === "native" ? "XLM" : ($payment["asset_code"] ?? "");
            $configuredAsset = get_option("stellar_horizon_asset", "XLM");
            $amount = (float) ($payment["amount"] ?? 0);
            $total = (float) $order->get_total();
            if ($assetCode !== $configuredAsset) {
                $order->add_order_note("Stellar payment ignored: wrong asset. Transaction " . $hash);
            } elseif ($amount + 0.0000001 < $total) {
                $order->add_order_note("Stellar underpayment received: " . $payment["amount"] . " " . $assetCode . ". Transaction " . $hash);
            } else {
                $order->update_status("processing", "Stellar payment confirmed. Transaction " . $hash);
                $order->add_order_note("Stellar transaction hash: " . $hash);
            }
            update_option("stellar_horizon_processed_" . $hash, true, false);
            update_option("stellar_horizon_cursor", $payment["paging_token"] ?? $cursor, false);
        }
    }
}
