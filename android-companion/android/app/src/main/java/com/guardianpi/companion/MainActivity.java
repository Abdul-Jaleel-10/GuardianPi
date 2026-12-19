package com.guardianpi.companion;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EmergencyCallPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
