package com.alliancecolis.client;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.text.TextUtils;

import androidx.core.app.NotificationManagerCompat;

public final class NativeAlertActionReceiver extends BroadcastReceiver {
    public static final String ACTION_STOP = "com.alliancecolis.client.ACTION_STOP_ALERT";
    private static final String EXTRA_TAG = "acStopTag";
    private static final String EXTRA_ID = "acStopId";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_STOP.equals(intent.getAction())) return;
        String tag = intent.getStringExtra(EXTRA_TAG);
        int id = intent.getIntExtra(EXTRA_ID, 0);
        if (!TextUtils.isEmpty(tag) && id != 0) NotificationManagerCompat.from(context).cancel(tag, id);
    }
}
