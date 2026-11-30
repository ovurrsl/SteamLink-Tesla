// Pure Node.js programmatic protobufjs schema for Steam Remote Play / In-Home Streaming.
// Zero .proto build step, zero .exe, zero .wasm, zero native addons.

import protobuf from 'protobufjs';

/** Steam Remote Play UDP Discovery Magic: 0xFFFFFFFF 0x214C5FA0 */
export const STEAM_DISCOVERY_MAGIC = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x21, 0x4c, 0x5f, 0xa0]);

const PROTO_SOURCE = `
syntax = "proto2";

// --- Discovery & Device Authorization (steammessages_remoteclient_discovery.proto) ---

enum ERemoteClientBroadcastMsg {
  k_ERemoteClientBroadcastMsgDiscovery = 0;
  k_ERemoteClientBroadcastMsgStatus = 1;
  k_ERemoteClientBroadcastMsgOffline = 2;
  k_ERemoteDeviceAuthorizationRequest = 3;
  k_ERemoteDeviceAuthorizationResponse = 4;
  k_ERemoteDeviceStreamingRequest = 5;
  k_ERemoteDeviceStreamingResponse = 6;
  k_ERemoteDeviceProofRequest = 7;
  k_ERemoteDeviceProofResponse = 8;
  k_ERemoteDeviceAuthorizationCancelRequest = 9;
  k_ERemoteDeviceStreamingCancelRequest = 10;
  k_ERemoteClientBroadcastMsgClientIDDeconflict = 11;
  k_ERemoteDeviceStreamTransportSignal = 12;
  k_ERemoteDeviceStreamingProgress = 13;
  k_ERemoteDeviceAuthorizationConfirmed = 14;
  k_ERemoteClientBroadcastMsgPairingState = 15;
  k_ERemoteClientBroadcastMsgPairingExclusivity = 16;
}

enum ERemoteClientService {
  k_ERemoteClientServiceNone = 0;
  k_ERemoteClientServiceRemoteControl = 1;
  k_ERemoteClientServiceGameStreaming = 2;
  k_ERemoteClientServiceSiteLicense = 4;
  k_ERemoteClientServiceContentCache = 8;
  k_ERemoteClientServiceContentServer = 16;
  k_ERemoteClientServiceManageDownloads = 32;
  k_ERemoteClientServiceRemoteInstallWithoutPin = 64;
  k_ERemoteClientServiceMultipleConnections = 128;
}

enum EVRLinkCaps {
  k_EVRLinkCapsUnknown = 0;
  k_EVRLinkCapsAvailable = 1;
  k_EVRLinkCapsUnimplemented = 2;
  k_EVRLinkCapsMissingHardwareEncoding = 3;
}

enum ERemoteDeviceAuthorizationResult {
  k_ERemoteDeviceAuthorizationSuccess = 0;
  k_ERemoteDeviceAuthorizationDenied = 1;
  k_ERemoteDeviceAuthorizationNotLoggedIn = 2;
  k_ERemoteDeviceAuthorizationOffline = 3;
  k_ERemoteDeviceAuthorizationBusy = 4;
  k_ERemoteDeviceAuthorizationInProgress = 5;
  k_ERemoteDeviceAuthorizationTimedOut = 6;
  k_ERemoteDeviceAuthorizationFailed = 7;
  k_ERemoteDeviceAuthorizationCanceled = 8;
}

enum EStreamDeviceFormFactor {
  k_EStreamDeviceFormFactorUnknown = 0;
  k_EStreamDeviceFormFactorPhone = 1;
  k_EStreamDeviceFormFactorTablet = 2;
  k_EStreamDeviceFormFactorComputer = 3;
  k_EStreamDeviceFormFactorTV = 4;
  k_EStreamDeviceFormFactorVRHeadset = 5;
}

enum EStreamTransport {
  k_EStreamTransportNone = 0;
  k_EStreamTransportUDP = 1;
  k_EStreamTransportUDPRelay_OBSOLETE = 2;
  k_EStreamTransportWebRTC_OBSOLETE = 3;
  k_EStreamTransportSDR = 4;
  k_EStreamTransportUDP_SNS = 5;
  k_EStreamTransportUDPRelay_SNS_OBSOLETE = 6;
}

enum EStreamInterface {
  k_EStreamInterfaceDefault = 0;
  k_EStreamInterfaceRecentGames = 1;
  k_EStreamInterfaceBigPicture = 2;
  k_EStreamInterfaceDesktop = 3;
  k_EStreamInterfaceSteamVR = 4;
}

enum ERemoteDeviceStreamingResult {
  k_ERemoteDeviceStreamingSuccess = 0;
  k_ERemoteDeviceStreamingUnauthorized = 1;
  k_ERemoteDeviceStreamingScreenLocked = 2;
  k_ERemoteDeviceStreamingFailed = 3;
  k_ERemoteDeviceStreamingBusy = 4;
  k_ERemoteDeviceStreamingInProgress = 5;
  k_ERemoteDeviceStreamingCanceled = 6;
  k_ERemoteDeviceStreamingDriversNotInstalled = 7;
  k_ERemoteDeviceStreamingDisabled = 8;
  k_ERemoteDeviceStreamingBroadcastingActive = 9;
  k_ERemoteDeviceStreamingVRActive = 10;
  k_ERemoteDeviceStreamingPINRequired = 11;
  k_ERemoteDeviceStreamingTransportUnavailable = 12;
  k_ERemoteDeviceStreamingInvisible = 13;
  k_ERemoteDeviceStreamingGameLaunchFailed = 14;
  k_ERemoteDeviceStreamingSteamVRNotInstalled = 15;
}

message CMsgRemoteClientBroadcastHeader {
  optional uint64 client_id = 1;
  optional ERemoteClientBroadcastMsg msg_type = 2 [default = k_ERemoteClientBroadcastMsgDiscovery];
  optional uint64 instance_id = 3;
  optional uint64 device_id_OBSOLETE = 4;
  optional bytes device_token = 5;
}

message CMsgRemoteClientBroadcastStatus {
  message User {
    optional fixed64 steamid = 1;
    optional uint32 auth_key_id = 2;
  }

  optional int32 version = 1;
  optional int32 min_version = 2;
  optional uint32 connect_port = 3;
  optional string hostname = 4;
  optional uint32 enabled_services = 6;
  optional int32 ostype = 7 [default = 0];
  optional bool is64bit = 8;
  repeated User users = 9;
  optional int32 euniverse = 11;
  optional uint32 timestamp = 12;
  optional bool screen_locked = 13;
  optional bool games_running = 14;
  repeated string mac_addresses = 15;
  optional uint32 download_lan_peer_group = 16;
  optional bool broadcasting_active = 17;
  optional bool vr_active = 18;
  optional uint32 content_cache_port = 19;
  repeated string ip_addresses = 20;
  optional string public_ip_address = 21;
  optional bool remoteplay_active = 22;
  optional uint32 supported_services = 23;
  optional bool steam_deck = 24;
  optional uint64 steam_version = 25;
  optional EVRLinkCaps vr_link_caps = 26 [default = k_EVRLinkCapsUnknown];
  optional fixed64 vr_link_invite_client_id = 27;
  optional fixed64 connected_paired_network_hash = 28;
  optional bool wifi_dongle_present = 29;
  optional bool is_low_spec_hardware = 30;
  optional uint32 gaming_device_type = 31;
  optional fixed64 connecting_paired_network_hash = 32;
}

message CMsgRemoteClientBroadcastDiscovery {
  optional uint32 seq_num = 1;
  repeated uint64 client_ids = 2;
}

message CMsgRemoteClientBroadcastClientIDDeconflict {
  repeated uint64 client_ids = 2;
}

message CMsgRemoteDeviceAuthorizationRequest {
  message CKeyEscrow_Ticket {
    optional bytes password = 1;
    optional uint64 identifier = 2;
    optional bytes payload = 3;
    optional uint32 timestamp = 4;
    optional EKeyEscrowUsage usage = 5 [default = k_EKeyEscrowUsageStreamingDevice];
    optional string device_name = 6;
    optional string device_model = 7;
    optional string device_serial = 8;
    optional uint32 device_provisioning_id = 9;
  }

  enum EKeyEscrowUsage {
    k_EKeyEscrowUsageStreamingDevice = 0;
  }

  required bytes device_token = 1;
  optional string device_name = 2;
  required bytes encrypted_request = 3;
  optional bytes auth_key = 4;
  optional uint32 request_id = 5;
}

message CMsgRemoteDeviceAuthorizationCancelRequest {
}

message CMsgRemoteDeviceAuthorizationResponse {
  required ERemoteDeviceAuthorizationResult result = 1 [default = k_ERemoteDeviceAuthorizationSuccess];
  optional fixed64 steamid = 2;
  optional bytes auth_key = 3;
  optional bytes device_token = 4;
}

message CMsgRemoteDeviceAuthorizationConfirmed {
  required ERemoteDeviceAuthorizationResult result = 1 [default = k_ERemoteDeviceAuthorizationSuccess];
}

message CMsgRemoteDeviceStreamingRequest {
  message ReservedGamepad {
    optional uint32 controller_type = 1;
    optional uint32 controller_subtype = 2;
  }

  required uint32 request_id = 1;
  optional int32 maximum_resolution_x = 2;
  optional int32 maximum_resolution_y = 3;
  optional int32 audio_channel_count = 4 [default = 2];
  optional string device_version = 5;
  optional bool stream_desktop = 6;
  optional bytes device_token = 7;
  optional bytes pin = 8;
  optional bool enable_video_streaming = 9 [default = true];
  optional bool enable_audio_streaming = 10 [default = true];
  optional bool enable_input_streaming = 11 [default = true];
  optional bool network_test = 12;
  optional uint64 client_id = 13;
  repeated EStreamTransport supported_transport = 14;
  optional bool restricted = 15;
  optional EStreamDeviceFormFactor form_factor = 16 [default = k_EStreamDeviceFormFactorUnknown];
  optional int32 gamepad_count = 17;
  repeated ReservedGamepad gamepads = 18;
  optional uint64 gameid = 19;
  optional EStreamInterface stream_interface = 20 [default = k_EStreamInterfaceDefault];
  optional int32 maximum_framerate_numerator = 21;
  optional int32 maximum_framerate_denominator = 22;
  optional bool display_hdr = 23;
}

message CMsgRemoteDeviceStreamingCancelRequest {
  required uint32 request_id = 1;
}

message CMsgRemoteDeviceStreamingProgress {
  required uint32 request_id = 1;
  optional float progress = 2;
}

message CMsgRemoteDeviceStreamingResponse {
  required uint32 request_id = 1;
  required ERemoteDeviceStreamingResult result = 2 [default = k_ERemoteDeviceStreamingSuccess];
  optional uint32 port = 3;
  optional bytes encrypted_session_key = 4;
  optional EStreamTransport transport = 6 [default = k_EStreamTransportUDP];
  optional string relay_server = 7;
  optional string cert = 8;
}

message CMsgRemoteDeviceProofRequest {
  required bytes challenge = 1;
  optional uint32 request_id = 2;
  optional bool update_secret = 3;
}

message CMsgRemoteDeviceProofResponse {
  required bytes response = 1;
  optional uint32 request_id = 2;
  optional bool updated_secret = 3;
}

// --- Stream Start (steammessages_remoteclient.proto) ---

message CMsgRemoteClientStartStream {
  message ReservedGamepad {
    optional uint32 controller_type = 1;
    optional uint32 controller_subtype = 2;
  }

  optional uint32 app_id = 1;
  optional int32 environment = 2;
  optional int32 gamepad_count = 3;
  optional int32 launch_option = 4 [default = -1];
  optional bool lock_parental_lock = 5 [default = false];
  optional string unlock_parental_lock = 6;
  optional int32 maximum_resolution_x = 7;
  optional int32 maximum_resolution_y = 8;
  repeated ReservedGamepad gamepads = 9;
  optional int32 audio_channel_count = 10 [default = 2];
  repeated EStreamTransport supported_transport = 11;
  optional int32 maximum_framerate_numerator = 12;
  optional int32 maximum_framerate_denominator = 13;
  optional bool display_hdr = 14;
  optional bool launch_only = 15 [default = false];
  optional int32 gaming_device_type = 16;
  optional int32 cloud_conflict_resolution = 17 [default = -1];
  optional int32 controller_config_conflict_resolution = 18 [default = -1];
}

message CMsgRemoteClientStartStreamResponse {
  message CloudConflict {
    optional uint32 appid = 1;
    optional uint32 local_time = 2;
    optional uint32 remote_time = 3;
  }

  optional int32 e_launch_result = 1 [default = 2];
  optional uint32 stream_port = 2;
  repeated int32 launch_options = 3;
  optional bytes auth_token = 4;
  optional EStreamTransport transport = 5 [default = k_EStreamTransportUDP];
  optional string relay_server = 6;
  optional string launch_task = 7;
  optional string launch_task_detail = 8;
  optional int32 launch_tasks_done = 9;
  optional int32 launch_tasks_total = 10;
  optional string vr_connection_params = 11;
  optional bool launch_only = 12 [default = false];
  optional CloudConflict cloud_conflict = 13;
}

// --- IHS Stream Control / Data (steammessages_remoteplay.proto) ---

enum EStreamChannel {
  k_EStreamChannelInvalid = -1;
  k_EStreamChannelDiscovery = 0;
  k_EStreamChannelControl = 1;
  k_EStreamChannelStats = 2;
  k_EStreamChannelDataChannelStart = 3;
}

enum EStreamDiscoveryMessage {
  k_EStreamDiscoveryPingRequest = 1;
  k_EStreamDiscoveryPingResponse = 2;
}

enum EStreamControlMessage {
  k_EStreamControlAuthenticationRequest = 1;
  k_EStreamControlAuthenticationResponse = 2;
  k_EStreamControlNegotiationInit = 3;
  k_EStreamControlNegotiationSetConfig = 4;
  k_EStreamControlNegotiationComplete = 5;
  k_EStreamControlClientHandshake = 6;
  k_EStreamControlServerHandshake = 7;
  k_EStreamControlStartNetworkTest = 8;
  k_EStreamControlKeepAlive = 9;
  k_EStreamControl_LAST_SETUP_MESSAGE = 15;
  k_EStreamControlStartAudioData = 50;
  k_EStreamControlStopAudioData = 51;
  k_EStreamControlStartVideoData = 52;
  k_EStreamControlStopVideoData = 53;
  k_EStreamControlInputMouseMotion = 54;
  k_EStreamControlInputMouseWheel = 55;
  k_EStreamControlInputMouseDown = 56;
  k_EStreamControlInputMouseUp = 57;
  k_EStreamControlInputKeyDown = 58;
  k_EStreamControlInputKeyUp = 59;
  k_EStreamControlInputGamepadAttached_OBSOLETE = 60;
  k_EStreamControlInputGamepadEvent_OBSOLETE = 61;
  k_EStreamControlInputGamepadDetached_OBSOLETE = 62;
  k_EStreamControlShowCursor = 63;
  k_EStreamControlHideCursor = 64;
  k_EStreamControlSetCursor = 65;
  k_EStreamControlGetCursorImage = 66;
  k_EStreamControlSetCursorImage = 67;
  k_EStreamControlDeleteCursor = 68;
  k_EStreamControlSetTargetFramerate = 69;
  k_EStreamControlInputLatencyTest = 70;
  k_EStreamControlOverlayEnabled = 74;
  k_EStreamControlVideoDecoderInfo = 80;
  k_EStreamControlSetTitle = 81;
  k_EStreamControlSetIcon = 82;
  k_EStreamControlQuitRequest = 83;
  k_EStreamControlSetQoS = 87;
  k_EStreamControlSetGammaRamp = 89;
  k_EStreamControlVideoEncoderInfo = 90;
  k_EStreamControlSetTargetBitrate = 94;
  k_EStreamControlSetActivity = 98;
  k_EStreamControlSetStreamingClientConfig = 99;
  k_EStreamControlSystemSuspend = 100;
  k_EStreamControlVirtualHereRequest = 102;
  k_EStreamControlVirtualHereReady = 103;
  k_EStreamControlVirtualHereShareDevice = 104;
  k_EStreamControlSetSpectatorMode = 105;
  k_EStreamControlRemoteHID = 106;
  k_EStreamControlStartMicrophoneData = 107;
  k_EStreamControlStopMicrophoneData = 108;
  k_EStreamControlInputText = 109;
  k_EStreamControlTouchConfigActive = 110;
  k_EStreamControlGetTouchConfigData = 111;
  k_EStreamControlSetTouchConfigData = 112;
  k_EStreamControlSaveTouchConfigLayout = 113;
  k_EStreamControlTouchActionSetActive = 114;
  k_EStreamControlGetTouchIconData = 115;
  k_EStreamControlSetTouchIconData = 116;
  k_EStreamControlInputTouchFingerDown = 117;
  k_EStreamControlInputTouchFingerMotion = 118;
  k_EStreamControlInputTouchFingerUp = 119;
  k_EStreamControlSetCaptureSize = 120;
  k_EStreamControlSetFlashState = 121;
  k_EStreamControlPause = 122;
  k_EStreamControlResume = 123;
  k_EStreamControlEnableHighResCapture = 124;
  k_EStreamControlDisableHighResCapture = 125;
  k_EStreamControlToggleMagnification = 126;
  k_EStreamControlSetCapslock = 127;
  k_EStreamControlSetKeymap = 128;
  k_EStreamControlStopRequest = 129;
  k_EStreamControlSetInputTemporarilyDisabled = 133;
  k_EStreamControlSetQualityOverride = 134;
  k_EStreamControlSetBitrateOverride = 135;
  k_EStreamControlShowOnScreenKeyboard = 136;
  k_EStreamControlControllerConfigMsg = 137;
  k_EStreamControlControllerPersonalizationUpdate = 138;
  k_EStreamControlPauseControllerInput = 143;
  k_EStreamControlResumeControllerInput = 144;
  k_EStreamControlVRConnectionReady = 145;
  k_EStreamControlSetCursorScale = 146;
  k_EStreamControlCaptureFailed = 147;
  k_EStreamControlVideoOverflow = 148;
}

enum EStreamVersion {
  k_EStreamVersionNone = 0;
  k_EStreamVersionCurrent = 1;
}

enum EStreamAudioCodec {
  k_EStreamAudioCodecNone = 0;
  k_EStreamAudioCodecRaw = 1;
  k_EStreamAudioCodecVorbis = 2;
  k_EStreamAudioCodecOpus = 3;
  k_EStreamAudioCodecMP3 = 4;
  k_EStreamAudioCodecAAC = 5;
}

enum EStreamVideoCodec {
  k_EStreamVideoCodecNone = 0;
  k_EStreamVideoCodecRaw = 1;
  k_EStreamVideoCodecVP8 = 2;
  k_EStreamVideoCodecVP9 = 3;
  k_EStreamVideoCodecH264 = 4;
  k_EStreamVideoCodecHEVC = 5;
  k_EStreamVideoCodecAV1 = 8;
  k_EStreamVideoCodecPyrowave = 9;
}

enum EStreamQualityPreference {
  k_EStreamQualityAutomatic = -1;
  k_EStreamQualityFast = 1;
  k_EStreamQualityBalanced = 2;
  k_EStreamQualityBeautiful = 3;
}

enum EStreamColorspace {
  k_EStreamColorspace_Unknown = 0;
  k_EStreamColorspace_BT601 = 1;
  k_EStreamColorspace_BT601_Full = 2;
  k_EStreamColorspace_BT709 = 3;
  k_EStreamColorspace_BT709_Full = 4;
  k_EStreamColorspace_HDR10 = 5;
}

enum EStreamP2PScope {
  k_EStreamP2PScopeAutomatic = 0;
  k_EStreamP2PScopeDisabled = 1;
  k_EStreamP2PScopeOnlyMe = 2;
  k_EStreamP2PScopeFriends = 3;
  k_EStreamP2PScopeEveryone = 4;
}

enum EStreamMouseButton {
  k_EStreamMouseButtonLeft = 1;
  k_EStreamMouseButtonRight = 2;
  k_EStreamMouseButtonMiddle = 16;
  k_EStreamMouseButtonX1 = 32;
  k_EStreamMouseButtonX2 = 64;
  k_EStreamMouseButtonUnknown = 4096;
}

enum EStreamMouseWheelDirection {
  k_EStreamMouseWheelUp = 120;
  k_EStreamMouseWheelDown = -120;
  k_EStreamMouseWheelLeft = 3;
  k_EStreamMouseWheelRight = 4;
}

enum EStreamActivity {
  k_EStreamActivityIdle = 1;
  k_EStreamActivityGame = 2;
  k_EStreamActivityDesktop = 3;
  k_EStreamActivitySecureDesktop = 4;
  k_EStreamActivityMusic = 5;
}

enum EStreamDataMessage {
  k_EStreamDataPacket = 1;
  k_EStreamDataLost = 2;
}

message CDiscoveryPingRequest {
  optional uint32 sequence = 1;
  optional uint32 packet_size_requested = 2;
}

message CDiscoveryPingResponse {
  optional uint32 sequence = 1;
  optional uint32 packet_size_received = 2;
}

message CStreamingClientHandshakeInfo {
  optional int32 network_test = 2;
}

message CClientHandshakeMsg {
  required CStreamingClientHandshakeInfo info = 1;
}

message CStreamingServerHandshakeInfo {
  optional int32 mtu = 1;
}

message CServerHandshakeMsg {
  required CStreamingServerHandshakeInfo info = 1;
}

message CAuthenticationRequestMsg {
  optional bytes token = 1;
  optional EStreamVersion version = 2;
  optional uint64 steamid = 3;
}

message CAuthenticationResponseMsg {
  enum AuthenticationResult {
    SUCCEEDED = 0;
    FAILED = 1;
  }
  optional AuthenticationResult result = 1;
  optional EStreamVersion version = 2;
}

message CKeepAliveMsg {
}

message CStreamVideoMode {
  required uint32 width = 1;
  required uint32 height = 2;
  optional uint32 refresh_rate = 3;
  optional uint32 refresh_rate_numerator = 4;
  optional uint32 refresh_rate_denominator = 5;
}

message CStreamVideoLimit {
  optional EStreamVideoCodec codec = 1;
  optional CStreamVideoMode mode = 2;
  optional int32 bitrate_kbps = 3;
  optional int32 burst_bitrate_kbps = 4;
}

message CStreamingClientCaps {
  optional string system_info = 1;
  optional bool system_can_suspend = 2;
  optional int32 maximum_decode_bitrate_kbps = 3;
  optional int32 maximum_burst_bitrate_kbps = 4;
  optional bool supports_video_hevc_OBSOLETE = 5;
  optional bool disable_steam_store = 6;
  optional bool disable_client_cursor = 7;
  optional bool disable_intel_hardware_encoding = 8;
  optional bool disable_amd_hardware_encoding = 9;
  optional bool disable_nvidia_hardware_encoding = 10;
  optional int32 form_factor = 11;
  optional bool has_on_screen_keyboard = 12;
  repeated EStreamColorspace supported_colorspaces = 13;
  repeated EStreamAudioCodec supported_audio_codecs = 14;
  repeated EStreamVideoCodec supported_video_codecs = 15;
  optional bool can_toggle_fullscreen = 16;
}

message CStreamingClientConfig {
  optional EStreamQualityPreference quality = 1 [default = k_EStreamQualityBalanced];
  optional uint32 desired_resolution_x = 2;
  optional uint32 desired_resolution_y = 3;
  optional uint32 desired_framerate_numerator = 4;
  optional uint32 desired_framerate_denominator = 5;
  optional int32 desired_bitrate_kbps = 6 [default = -1];
  optional bool enable_hardware_decoding = 7 [default = true];
  optional bool enable_performance_overlay = 8 [default = false];
  optional bool enable_video_streaming = 9 [default = true];
  optional bool enable_audio_streaming = 10 [default = true];
  optional bool enable_input_streaming = 11 [default = true];
  optional int32 audio_channels = 12 [default = 2];
  optional bool enable_video_hevc = 13 [default = false];
  optional bool enable_performance_icons = 14 [default = true];
  optional bool enable_microphone_streaming = 15 [default = false];
  optional string controller_overlay_hotkey = 16;
  optional bool enable_touch_controller_OBSOLETE = 17 [default = false];
  optional EStreamP2PScope p2p_scope = 19 [default = k_EStreamP2PScopeAutomatic];
  optional bool enable_audio_uncompressed = 20 [default = false];
  optional CStreamVideoLimit display_limit = 21;
  optional CStreamVideoLimit quality_limit = 22;
  optional CStreamVideoLimit runtime_limit = 23;
  repeated CStreamVideoLimit decoder_limit = 24;
  optional bool enable_unreliable_fec = 25 [default = false];
  optional bool enable_video_av1 = 26 [default = false];
  optional bool windowed = 27;
  optional float window_pixel_density = 28;
  optional int32 window_width = 29;
  optional int32 window_height = 30;
  optional int32 window_position_x = 31;
  optional int32 window_position_y = 32;
  optional int32 window_frame_offset_x = 33;
  optional int32 window_frame_offset_y = 34;
  optional bool enable_video_pyrowave = 35 [default = false];
}

message CNegotiatedConfig {
  optional bool reliable_data = 1;
  optional EStreamAudioCodec selected_audio_codec = 2;
  optional EStreamVideoCodec selected_video_codec = 3;
  repeated CStreamVideoMode available_video_modes_OBSOLETE = 4;
  optional bool enable_remote_hid = 5;
  optional bool enable_touch_input = 6;
  optional bool disable_client_cursor = 7;
}

message CNegotiationInitMsg {
  optional bool reliable_data = 1;
  repeated EStreamAudioCodec supported_audio_codecs = 2;
  repeated EStreamVideoCodec supported_video_codecs = 3;
  optional bool supports_remote_hid = 4;
  optional bool supports_touch_input = 5;
  optional int32 os_type = 6;
  optional int32 gaming_device_type = 7;
}

message CNegotiationSetConfigMsg {
  required CNegotiatedConfig config = 1;
  optional CStreamingClientConfig streaming_client_config = 2;
  optional CStreamingClientCaps streaming_client_caps = 3;
}

message CNegotiationCompleteMsg {
}

message CStartAudioDataMsg {
  required uint32 channel = 2;
  optional EStreamAudioCodec codec = 3;
  optional bytes codec_data = 4;
  optional uint32 frequency = 5;
  optional uint32 channels = 6;
}

message CStopAudioDataMsg {
}

message CStartVideoDataMsg {
  required uint32 channel = 1;
  optional EStreamVideoCodec codec = 2;
  optional bytes codec_data = 3;
  optional uint32 width = 4;
  optional uint32 height = 5;
}

message CStopVideoDataMsg {
}

message CStreamDataLostMsg {
  repeated uint32 packets = 1;
}

message CVideoDecoderInfoMsg {
  optional string info = 1;
  optional int32 threads = 2;
}

message CVideoEncoderInfoMsg {
  optional string info = 1;
}

message CSetStreamingClientConfig {
  required CStreamingClientConfig config = 1;
}

message CSetQoSMsg {
  required bool use_qos = 1;
}

message CSetTargetFramerateMsg {
  required uint32 framerate = 1;
  optional uint32 reasons = 2;
  optional uint32 framerate_numerator = 3;
  optional uint32 framerate_denominator = 4;
}

message CSetTargetBitrateMsg {
  required int32 bitrate = 1;
}

message CSetActivityMsg {
  optional EStreamActivity activity = 1;
  optional uint32 appid = 2;
  optional uint64 gameid = 3;
  optional string game_name = 4;
}

message CSetTitleMsg {
  optional string text = 1;
}

message CPauseMsg {
}

message CResumeMsg {
}

message CStopRequest {
}

message CQuitRequest {
}

message CInputMouseMotionMsg {
  optional uint32 input_mark = 1;
  optional float x_normalized = 2;
  optional float y_normalized = 3;
  optional int32 dx = 4;
  optional int32 dy = 5;
}

message CInputMouseWheelMsg {
  optional uint32 input_mark = 1;
  required EStreamMouseWheelDirection direction = 2;
  optional float amount = 3 [default = 1];
}

message CInputMouseDownMsg {
  optional uint32 input_mark = 1;
  required EStreamMouseButton button = 2;
}

message CInputMouseUpMsg {
  optional uint32 input_mark = 1;
  required EStreamMouseButton button = 2;
}

message CInputKeyDownMsg {
  optional uint32 input_mark = 1;
  required uint32 scancode = 2;
  optional uint32 modifiers = 3;
  optional uint32 keycode = 4;
}

message CInputKeyUpMsg {
  optional uint32 input_mark = 1;
  required uint32 scancode = 2;
  optional uint32 modifiers = 3;
  optional uint32 keycode = 4;
}

message CInputTextMsg {
  optional uint32 input_mark = 1;
  required string text_utf8 = 2;
}

// Convenience / legacy-compatible Gamepad state message
message CInputGamepadStateMsg {
  optional uint32 input_mark = 1;
  optional uint32 controller_id = 2;
  optional uint32 buttons = 3;
  optional int32 left_stick_x = 4;
  optional int32 left_stick_y = 5;
  optional int32 right_stick_x = 6;
  optional int32 right_stick_y = 7;
  optional int32 left_trigger = 8;
  optional int32 right_trigger = 9;
}

// --- Remote HID (steammessages_hiddevices.proto) ---

enum EHIDDeviceLocation {
  k_EDeviceLocationLocal = 0;
  k_EDeviceLocationRemote = 2;
  k_EDeviceLocationAny = 3;
}

enum EHIDDeviceDisconnectMethod {
  k_EDeviceDisconnectMethodUnknown = 0;
  k_EDeviceDisconnectMethodBluetooth = 1;
  k_EDeviceDisconnectMethodFeatureReport = 2;
  k_EDeviceDisconnectMethodOutputReport = 3;
}

message CRemoteHIDMsg {
  optional bytes data = 1;
  optional bool active_input = 2;
}

message CHIDDeviceInfo {
  optional EHIDDeviceLocation location = 1 [default = k_EDeviceLocationLocal];
  optional string path = 2;
  optional uint32 vendor_id = 3;
  optional uint32 product_id = 4;
  optional string serial_number = 5;
  optional uint32 release_number = 6;
  optional string manufacturer_string = 7;
  optional string product_string = 8;
  optional uint32 usage_page = 9;
  optional uint32 usage = 10;
  optional int32 interface_number = 11 [default = -1];
  optional int32 ostype = 12 [default = -1];
  optional bool is_generic_gamepad = 13;
  optional bool is_generic_joystick = 14;
  optional uint32 caps_bits = 15;
  optional uint32 session_id = 16;
  optional uint32 eControllerType_OBSOLETE = 17 [default = 0];
  optional bool is_xinput_device_OBSOLETE = 18 [default = false];
  optional uint32 session_remote_play_together_appid = 19;
  optional bool is_steamvr_device = 20 [default = false];
  optional uint32 caps_bits2 = 21;
}

message CHIDDeviceInputReport {
  optional bytes full_report = 1;
  optional bytes delta_report = 2;
  optional uint32 delta_report_size = 3;
  optional uint32 delta_report_crc = 4;
}

message CHIDMessageToRemote {
  message DeviceOpen {
    optional CHIDDeviceInfo info = 1;
  }
  message DeviceClose {
    optional uint32 device = 1;
  }
  message DeviceWrite {
    optional uint32 device = 1;
    optional bytes data = 2;
  }
  message DeviceRead {
    optional uint32 device = 1;
    optional uint32 length = 2;
    optional int32 timeout_ms = 3;
  }
  message DeviceSendFeatureReport {
    optional uint32 device = 1;
    optional bytes data = 2;
  }
  message DeviceGetFeatureReport {
    optional uint32 device = 1;
    optional bytes report_number = 2;
    optional uint32 length = 3;
  }
  message DeviceGetVendorString {
    optional uint32 device = 1;
  }
  message DeviceGetProductString {
    optional uint32 device = 1;
  }
  message DeviceGetSerialNumberString {
    optional uint32 device = 1;
  }
  message DeviceStartInputReports {
    optional uint32 device = 1;
    optional uint32 length = 2;
  }
  message DeviceRequestFullReport {
    optional uint32 device = 1;
  }
  message DeviceDisconnect {
    optional uint32 device = 1;
    optional EHIDDeviceDisconnectMethod disconnectMethod = 2 [default = k_EDeviceDisconnectMethodUnknown];
    optional bytes data = 3;
  }

  optional uint32 request_id = 1;
  oneof command {
    DeviceOpen device_open = 2;
    DeviceClose device_close = 3;
    DeviceWrite device_write = 4;
    DeviceRead device_read = 5;
    DeviceSendFeatureReport device_send_feature_report = 6;
    DeviceGetFeatureReport device_get_feature_report = 7;
    DeviceGetVendorString device_get_vendor_string = 8;
    DeviceGetProductString device_get_product_string = 9;
    DeviceGetSerialNumberString device_get_serial_number_string = 10;
    DeviceStartInputReports device_start_input_reports = 11;
    DeviceRequestFullReport device_request_full_report = 12;
    DeviceDisconnect device_disconnect = 13;
  }
}

message CHIDMessageFromRemote {
  message UpdateDeviceList {
    repeated CHIDDeviceInfo devices = 1;
  }
  message RequestResponse {
    optional uint32 request_id = 1;
    optional int32 result = 2;
    optional bytes data = 3;
  }
  message DeviceInputReports {
    message DeviceInputReport {
      optional uint32 device = 1;
      repeated CHIDDeviceInputReport reports = 2;
    }
    repeated DeviceInputReport device_reports = 1;
  }
  message CloseDevice {
    optional uint32 device = 1;
  }
  message CloseAllDevices {
  }

  oneof command {
    UpdateDeviceList update_device_list = 1;
    RequestResponse response = 2;
    DeviceInputReports reports = 3;
    CloseDevice close_device = 4;
    CloseAllDevices close_all_devices = 5;
  }
}
`;

export const root = protobuf.parse(PROTO_SOURCE, { keepCase: true }).root;

// --- Exported Enums ---
export const ERemoteClientBroadcastMsg = root.lookupEnum('ERemoteClientBroadcastMsg').values;
export const ERemoteClientService = root.lookupEnum('ERemoteClientService').values;
export const EVRLinkCaps = root.lookupEnum('EVRLinkCaps').values;
export const ERemoteDeviceAuthorizationResult = root.lookupEnum('ERemoteDeviceAuthorizationResult').values;
export const EStreamDeviceFormFactor = root.lookupEnum('EStreamDeviceFormFactor').values;
export const EStreamTransport = root.lookupEnum('EStreamTransport').values;
export const EStreamInterface = root.lookupEnum('EStreamInterface').values;
export const ERemoteDeviceStreamingResult = root.lookupEnum('ERemoteDeviceStreamingResult').values;
export const EStreamChannel = root.lookupEnum('EStreamChannel').values;
export const EStreamDiscoveryMessage = root.lookupEnum('EStreamDiscoveryMessage').values;
export const EStreamControlMessage = root.lookupEnum('EStreamControlMessage').values;
export const EStreamVersion = root.lookupEnum('EStreamVersion').values;
export const EStreamAudioCodec = root.lookupEnum('EStreamAudioCodec').values;
export const EStreamVideoCodec = root.lookupEnum('EStreamVideoCodec').values;
export const EStreamQualityPreference = root.lookupEnum('EStreamQualityPreference').values;
export const EStreamColorspace = root.lookupEnum('EStreamColorspace').values;
export const EStreamP2PScope = root.lookupEnum('EStreamP2PScope').values;
export const EStreamMouseButton = root.lookupEnum('EStreamMouseButton').values;
export const EStreamMouseWheelDirection = root.lookupEnum('EStreamMouseWheelDirection').values;
export const EStreamActivity = root.lookupEnum('EStreamActivity').values;
export const EStreamDataMessage = root.lookupEnum('EStreamDataMessage').values;
export const EHIDDeviceLocation = root.lookupEnum('EHIDDeviceLocation').values;
export const EHIDDeviceDisconnectMethod = root.lookupEnum('EHIDDeviceDisconnectMethod').values;

export const enums = {
  ERemoteClientBroadcastMsg,
  ERemoteClientService,
  EVRLinkCaps,
  ERemoteDeviceAuthorizationResult,
  EStreamDeviceFormFactor,
  EStreamTransport,
  EStreamInterface,
  ERemoteDeviceStreamingResult,
  EStreamChannel,
  EStreamDiscoveryMessage,
  EStreamControlMessage,
  EStreamVersion,
  EStreamAudioCodec,
  EStreamVideoCodec,
  EStreamQualityPreference,
  EStreamColorspace,
  EStreamP2PScope,
  EStreamMouseButton,
  EStreamMouseWheelDirection,
  EStreamActivity,
  EStreamDataMessage,
  EHIDDeviceLocation,
  EHIDDeviceDisconnectMethod,
};

// --- Exported Message Types ---
export const CMsgRemoteClientBroadcastHeader = root.lookupType('CMsgRemoteClientBroadcastHeader');
export const CMsgRemoteClientBroadcastStatus = root.lookupType('CMsgRemoteClientBroadcastStatus');
export const CMsgRemoteClientBroadcastDiscovery = root.lookupType('CMsgRemoteClientBroadcastDiscovery');
export const CMsgRemoteClientBroadcastClientIDDeconflict = root.lookupType('CMsgRemoteClientBroadcastClientIDDeconflict');
export const CMsgRemoteDeviceAuthorizationRequest = root.lookupType('CMsgRemoteDeviceAuthorizationRequest');
export const CKeyEscrow_Ticket = root.lookupType('CMsgRemoteDeviceAuthorizationRequest.CKeyEscrow_Ticket');
export const CMsgRemoteDeviceAuthorizationCancelRequest = root.lookupType('CMsgRemoteDeviceAuthorizationCancelRequest');
export const CMsgRemoteDeviceAuthorizationResponse = root.lookupType('CMsgRemoteDeviceAuthorizationResponse');
export const CMsgRemoteDeviceAuthorizationConfirmed = root.lookupType('CMsgRemoteDeviceAuthorizationConfirmed');
export const CMsgRemoteDeviceStreamingRequest = root.lookupType('CMsgRemoteDeviceStreamingRequest');
export const CMsgRemoteDeviceStreamingCancelRequest = root.lookupType('CMsgRemoteDeviceStreamingCancelRequest');
export const CMsgRemoteDeviceStreamingProgress = root.lookupType('CMsgRemoteDeviceStreamingProgress');
export const CMsgRemoteDeviceStreamingResponse = root.lookupType('CMsgRemoteDeviceStreamingResponse');
export const CMsgRemoteDeviceProofRequest = root.lookupType('CMsgRemoteDeviceProofRequest');
export const CMsgRemoteDeviceProofResponse = root.lookupType('CMsgRemoteDeviceProofResponse');
export const CMsgRemoteClientStartStream = root.lookupType('CMsgRemoteClientStartStream');
export const CMsgRemoteClientStartStreamResponse = root.lookupType('CMsgRemoteClientStartStreamResponse');

export const CDiscoveryPingRequest = root.lookupType('CDiscoveryPingRequest');
export const CDiscoveryPingResponse = root.lookupType('CDiscoveryPingResponse');
export const CStreamingClientHandshakeInfo = root.lookupType('CStreamingClientHandshakeInfo');
export const CClientHandshakeMsg = root.lookupType('CClientHandshakeMsg');
export const CStreamingServerHandshakeInfo = root.lookupType('CStreamingServerHandshakeInfo');
export const CServerHandshakeMsg = root.lookupType('CServerHandshakeMsg');
export const CAuthenticationRequestMsg = root.lookupType('CAuthenticationRequestMsg');
export const CAuthenticationResponseMsg = root.lookupType('CAuthenticationResponseMsg');
export const CKeepAliveMsg = root.lookupType('CKeepAliveMsg');
export const CStreamVideoMode = root.lookupType('CStreamVideoMode');
export const CStreamVideoLimit = root.lookupType('CStreamVideoLimit');
export const CStreamingClientCaps = root.lookupType('CStreamingClientCaps');
export const CStreamingClientConfig = root.lookupType('CStreamingClientConfig');
export const CNegotiatedConfig = root.lookupType('CNegotiatedConfig');
export const CNegotiationInitMsg = root.lookupType('CNegotiationInitMsg');
export const CNegotiationSetConfigMsg = root.lookupType('CNegotiationSetConfigMsg');
export const CNegotiationCompleteMsg = root.lookupType('CNegotiationCompleteMsg');
export const CStartAudioDataMsg = root.lookupType('CStartAudioDataMsg');
export const CStopAudioDataMsg = root.lookupType('CStopAudioDataMsg');
export const CStartVideoDataMsg = root.lookupType('CStartVideoDataMsg');
export const CStopVideoDataMsg = root.lookupType('CStopVideoDataMsg');
export const CStreamDataLostMsg = root.lookupType('CStreamDataLostMsg');
export const CVideoDecoderInfoMsg = root.lookupType('CVideoDecoderInfoMsg');
export const CVideoEncoderInfoMsg = root.lookupType('CVideoEncoderInfoMsg');
export const CSetStreamingClientConfig = root.lookupType('CSetStreamingClientConfig');
export const CSetQoSMsg = root.lookupType('CSetQoSMsg');
export const CSetTargetFramerateMsg = root.lookupType('CSetTargetFramerateMsg');
export const CSetTargetBitrateMsg = root.lookupType('CSetTargetBitrateMsg');
export const CSetActivityMsg = root.lookupType('CSetActivityMsg');
export const CSetTitleMsg = root.lookupType('CSetTitleMsg');
export const CPauseMsg = root.lookupType('CPauseMsg');
export const CResumeMsg = root.lookupType('CResumeMsg');
export const CStopRequest = root.lookupType('CStopRequest');
export const CQuitRequest = root.lookupType('CQuitRequest');

export const CInputMouseMotionMsg = root.lookupType('CInputMouseMotionMsg');
export const CInputMouseWheelMsg = root.lookupType('CInputMouseWheelMsg');
export const CInputMouseDownMsg = root.lookupType('CInputMouseDownMsg');
export const CInputMouseUpMsg = root.lookupType('CInputMouseUpMsg');
export const CInputKeyDownMsg = root.lookupType('CInputKeyDownMsg');
export const CInputKeyUpMsg = root.lookupType('CInputKeyUpMsg');
export const CInputTextMsg = root.lookupType('CInputTextMsg');
export const CInputGamepadStateMsg = root.lookupType('CInputGamepadStateMsg');

export const CRemoteHIDMsg = root.lookupType('CRemoteHIDMsg');
export const CHIDDeviceInfo = root.lookupType('CHIDDeviceInfo');
export const CHIDDeviceInputReport = root.lookupType('CHIDDeviceInputReport');
export const CHIDMessageToRemote = root.lookupType('CHIDMessageToRemote');
export const CHIDMessageFromRemote = root.lookupType('CHIDMessageFromRemote');

export const messages = {
  CMsgRemoteClientBroadcastHeader,
  CMsgRemoteClientBroadcastStatus,
  CMsgRemoteClientBroadcastDiscovery,
  CMsgRemoteClientBroadcastClientIDDeconflict,
  CMsgRemoteDeviceAuthorizationRequest,
  CKeyEscrow_Ticket,
  CMsgRemoteDeviceAuthorizationCancelRequest,
  CMsgRemoteDeviceAuthorizationResponse,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingCancelRequest,
  CMsgRemoteDeviceStreamingProgress,
  CMsgRemoteDeviceStreamingResponse,
  CMsgRemoteDeviceProofRequest,
  CMsgRemoteDeviceProofResponse,
  CMsgRemoteClientStartStream,
  CMsgRemoteClientStartStreamResponse,
  CDiscoveryPingRequest,
  CDiscoveryPingResponse,
  CStreamingClientHandshakeInfo,
  CClientHandshakeMsg,
  CStreamingServerHandshakeInfo,
  CServerHandshakeMsg,
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CKeepAliveMsg,
  CStreamVideoMode,
  CStreamVideoLimit,
  CStreamingClientCaps,
  CStreamingClientConfig,
  CNegotiatedConfig,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CNegotiationCompleteMsg,
  CStartAudioDataMsg,
  CStopAudioDataMsg,
  CStartVideoDataMsg,
  CStopVideoDataMsg,
  CStreamDataLostMsg,
  CVideoDecoderInfoMsg,
  CVideoEncoderInfoMsg,
  CSetStreamingClientConfig,
  CSetQoSMsg,
  CSetTargetFramerateMsg,
  CSetTargetBitrateMsg,
  CSetActivityMsg,
  CSetTitleMsg,
  CPauseMsg,
  CResumeMsg,
  CStopRequest,
  CQuitRequest,
  CInputMouseMotionMsg,
  CInputMouseWheelMsg,
  CInputMouseDownMsg,
  CInputMouseUpMsg,
  CInputKeyDownMsg,
  CInputKeyUpMsg,
  CInputTextMsg,
  CInputGamepadStateMsg,
  CRemoteHIDMsg,
  CHIDDeviceInfo,
  CHIDDeviceInputReport,
  CHIDMessageToRemote,
  CHIDMessageFromRemote,
};

function sanitizeForProtobuf(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeForProtobuf);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = sanitizeForProtobuf(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Encode a protobufjs Type instance from a plain object (supporting BigInt/Buffer).
 * @param {protobuf.Type} Type
 * @param {Record<string, unknown>} obj
 * @returns {Buffer}
 */
export function encodeMessage(Type, obj = {}) {
  const sanitized = sanitizeForProtobuf(obj);
  const msg = Type.fromObject(sanitized);
  return Buffer.from(Type.encode(msg).finish());
}

/**
 * Decode a buffer into a plain JS object (longs as decimal strings, bytes as Buffer, enums as numbers).
 * @param {protobuf.Type} Type
 * @param {Uint8Array|Buffer} buf
 * @returns {Record<string, unknown>}
 */
export function decodeMessage(Type, buf) {
  const msg = Type.decode(buf);
  return Type.toObject(msg, {
    longs: String,
    enums: Number,
    bytes: Buffer,
    defaults: false,
  });
}

/**
 * Build a Steam Remote Play UDP broadcast/discovery datagram:
 * [STEAM_DISCOVERY_MAGIC (8B)] [u32LE headerLen] [headerBytes] [u32LE bodyLen] [bodyBytes]
 *
 * @param {Record<string, unknown>} headerObj
 * @param {Record<string, unknown>|null} bodyObj
 * @param {protobuf.Type|null} BodyType
 * @returns {Buffer}
 */
export function encodeBroadcastPacket(headerObj, bodyObj = null, BodyType = null) {
  const headerBytes = encodeMessage(CMsgRemoteClientBroadcastHeader, headerObj);
  const bodyBytes = bodyObj && BodyType ? encodeMessage(BodyType, bodyObj) : Buffer.alloc(0);
  const pkt = Buffer.alloc(8 + 4 + headerBytes.length + 4 + bodyBytes.length);
  STEAM_DISCOVERY_MAGIC.copy(pkt, 0);
  pkt.writeUInt32LE(headerBytes.length, 8);
  headerBytes.copy(pkt, 12);
  pkt.writeUInt32LE(bodyBytes.length, 12 + headerBytes.length);
  if (bodyBytes.length > 0) {
    bodyBytes.copy(pkt, 16 + headerBytes.length);
  }
  return pkt;
}

/**
 * Parse a Steam Remote Play UDP broadcast/discovery datagram.
 * Returns null if magic or framing is invalid.
 *
 * @param {Buffer|Uint8Array} raw
 * @returns {{ header: Record<string, unknown>, payload: Buffer, msgType: number } | null}
 */
export function decodeBroadcastPacket(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  if (buf.length < 16) return null;
  if (!buf.subarray(0, 8).equals(STEAM_DISCOVERY_MAGIC)) return null;

  const headerLen = buf.readUInt32LE(8);
  if (12 + headerLen + 4 > buf.length) return null;

  const headerBytes = buf.subarray(12, 12 + headerLen);
  const payloadLen = buf.readUInt32LE(12 + headerLen);
  const payloadStart = 16 + headerLen;
  if (payloadStart + payloadLen !== buf.length) return null;

  const header = decodeMessage(CMsgRemoteClientBroadcastHeader, headerBytes);
  const msgType = header.msg_type ?? ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery;
  const payload = buf.subarray(payloadStart, payloadStart + payloadLen);
  return { header, payload, msgType };
}
