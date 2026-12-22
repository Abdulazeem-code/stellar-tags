# WooCommerce Horizon Confirm

A WooCommerce plugin that confirms Stellar payments from Horizon using the `wc<order_id>` memo convention.

Configure the store Stellar address, network, and asset under WordPress settings. The plugin polls every minute and:

- marks exact or overpaid `on-hold` orders as `processing`;
- adds a transaction-hash order note;
- leaves underpayments on hold and adds an order note;
- ignores wrong assets and wrong memos;
- stores processed transaction hashes and a Horizon cursor exactly once.
